/* GraphView : logique des alertes côté serveur (sans Firestore ni réseau, pour pouvoir la tester).
   Mêmes règles que l'appli (index.html, section « alertes de prix et de zones ») :
   - prix : une fois, quand le prix franchit le niveau (au-dessus ou en dessous selon le prix à la création) ;
   - ligne tracée (oblique) : une fois, quand le prix passe de l'autre côté de la ligne, suivie dans le temps ;
   - zones : OB et FVG affichés de la paire et de l'unité ouvertes en dernier (+ unité supérieure) : première vraie entrée,
     et entrée à 70 % dans un OB. Une zone déjà touchée quand on la voit pour la première fois ne prévient pas.
   Le serveur ne voit pas chaque transaction comme l'appli : il lit les bougies de 1 minute depuis son dernier passage
   et compare leurs plus hauts et plus bas (une mèche entre deux passages est donc bien vue). */
'use strict';
const { findOB, findFVG, obScore } = require('./smc');

const TFS = { '1m': ['1m', 60], '5m': ['5m', 300], '15m': ['15m', 900], '1H': ['1H', 3600], '4H': ['4H', 14400], '1J': ['1Dutc', 86400] };
const MXTF = { '1m': 'Min1', '5m': 'Min5', '15m': 'Min15', '1H': 'Min60', '4H': 'Hour4', '1J': 'Day1' };
const INSTRE = /^([A-Z0-9]+-USDT-SWAP|mexc:[A-Z0-9]+_USDT)$/;
const OPTS = { ob: false, fvg: false, obq: true, obMin: 0, len: 5, obs: 0.8, fvgMin: 0.6, mtf: '' }; // valeurs par défaut de l'appli
const MAXBACK = 15 * 60000; // après une interruption, on ne remonte pas plus de 15 min en arrière (pas de vieilles alertes)
const isMX = i => i.startsWith('mexc:');
const asset = i => isMX(i) ? i.slice(5).replace('_', '-') + '-SWAP' : i;
const symName = i => asset(i).replace('-SWAP', '').replace('-', '/');
const exName = i => isMX(i) ? 'MEXC' : 'OKX';
const fmtP = (v, d) => (+v).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });

/* niveau d'une ligne tracée à l'instant t (même calcul que lineAt dans l'appli ; t en heure interne de l'appareil) */
function lineAt(g, t) {
  const A = g.a, B = g.b, ok = q => q && Number.isFinite(q.t) && Number.isFinite(q.p);
  if (!ok(A) || !ok(B) || A.t === B.t) return null;
  if (g.ext === 'hray') { if (B.t > A.t ? t < A.t : t > A.t) return null } else if (g.ext !== 'xline' && t < Math.min(A.t, B.t)) return null;
  return A.p + (B.p - A.p) * (t - A.t) / (B.t - A.t);
}

/* zones actives comme dans l'appli : unité courante (12 OB, 12 FVG) et unité supérieure (8 + 8) */
function zonesOf(B, opts, u, max, dirFilter) {
  const out = []; if (B.length < 20) return out;
  const keep = o => (opts.obq === false || !(+opts.obMin > 0) || !o.q || o.q.n >= +opts.obMin)
    && (!dirFilter || (opts.obDir === 'up' ? o.up : opts.obDir === 'down' ? !o.up : true)); // « OB affichés » : haussiers, baissiers ou les deux (unité courante seulement, comme l'appli)
  if (opts.ob) for (const o of obScore(B, findOB(B, +opts.obs), +opts.fvgMin, +opts.len).filter(o => o.end === null && keep(o)).slice(-max))
    out.push({ k: 'OB|' + u + '|' + B[o.i].time + '|' + o.top, kind: 'OB', u, up: o.up, top: o.top, bot: o.bot, q: opts.obq !== false && o.q ? o.q.n : null });
  if (opts.fvg) for (const f of findFVG(B, +opts.fvgMin, opts.fvgStrict !== false).filter(f => f.end === null).slice(-max))
    out.push({ k: 'FVG|' + u + '|' + B[f.i].time + '|' + f.top, kind: 'FVG', u, up: f.up, top: f.top, bot: f.bot, q: null });
  return out;
}
const zoneCfg = (inst, tf, o) => [inst, tf, o.mtf || '', o.obs, o.fvgMin, !!o.ob, !!o.fvg, o.obq !== false, +o.obMin || 0, o.len, o.fvgStrict !== false, o.obDir || ''].join('|');
const touch = (z, c) => c.low <= z.top && c.high >= z.bot;
const deep70 = (z, c) => { const h = z.top - z.bot; return z.up ? c.low <= z.top - 0.7 * h && c.high >= z.bot : c.high >= z.bot + 0.7 * h && c.low <= z.top };
// même machine à états que l'appli : 'out' (prix dehors), 'in' (déjà dedans à la première vue), 'done' (alerte envoyée)
function step(was, on) { if (on && was === 'out') return ['done', true]; if (!on && was === 'in') return ['out', false]; return [was, false] }

/* Un passage pour un utilisateur.
   u = { alerts, inst, tf, opts, tz }  (réglages synchronisés de son compte ; tz = décalage interne de son appareil en secondes)
   st = état gardé par le serveur entre deux passages (null au premier passage)
   mk = { m1(inst) -> bougies de 1 min récentes [{time (s, UTC), open, high, low, close}] avec .dec (décimales),
          bars(inst, tf, n) -> bougies pour la détection }   (fonctions async)
   Rend { notes: [{title, body, tag}], fired: [{id, p}], st } */
async function evaluate(u, st, now, mk, log = () => { }) {
  const alerts = Object.assign({ list: [], zt: false, z70: false }, u.alerts || {});
  const list = (Array.isArray(alerts.list) ? alerts.list : []).filter(a => a && INSTRE.test(a.inst) && Number.isFinite(+a.p));
  const opts = Object.assign({}, OPTS, u.opts || {}), tz = Number.isFinite(u.tz) ? u.tz : 0;
  const prev = st && Number.isFinite(st.lt) ? st : null;
  const ns = { lt: now, fired: {}, zc: '', z: [] }, notes = [], fired = [];
  const since = prev ? Math.floor(Math.max(prev.lt, now - MAXBACK) / 60000) * 60000 : null; // la minute en cours au dernier passage est relue (sans risque de double alerte)
  const m1c = new Map(), m1 = inst => { if (!m1c.has(inst)) m1c.set(inst, mk.m1(inst).catch(e => { log('bougies 1 min ' + inst + ' : ' + e.message); return null })); return m1c.get(inst) };

  // 1) alertes de prix et de lignes
  const live = new Set(list.map(a => a.id));
  for (const [id, t] of Object.entries((prev && prev.fired) || {})) if (live.has(id)) ns.fired[id] = t; // déjà envoyées : jamais deux fois
  for (const a of list) {
    if (!a.on || !a.id || ns.fired[a.id] || !prev) continue;
    const C = await m1(a.inst); if (!C) continue;
    const from = Math.max(since, Number.isFinite(a.at) ? Math.floor(a.at / 60000) * 60000 + 60000 : 0); // la minute de création est surveillée par l'appli (ouverte à ce moment-là)
    for (const c of C) {
      if (c.time * 1000 < from) continue;
      let lv = +a.p;
      if (a.kind === 'line') { const l1 = lineAt(a, c.time + tz), l2 = lineAt(a, c.time + 60 + tz); if (l1 === null && l2 === null) continue; lv = a.dir === 'up' ? Math.min(l1 ?? l2, l2 ?? l1) : Math.max(l1 ?? l2, l2 ?? l1) }
      if (a.dir === 'up' ? c.high >= lv : c.low <= lv) {
        const px = a.dir === 'up' ? Math.max(c.close, Math.min(c.high, lv)) : Math.min(c.close, Math.max(c.low, lv)), d = C.dec;
        ns.fired[a.id] = now; fired.push({ id: a.id, p: lv });
        if (a.kind === 'line') notes.push({ title: `${symName(a.inst)} a croisé ta ligne ${a.dir === 'up' ? 'vers le haut' : 'vers le bas'}`, body: 'Prix : ' + fmtP(px, d) + ' · ligne à ' + fmtP(lv, d) + ' (' + exName(a.inst) + ')' });
        else notes.push({ title: `${symName(a.inst)} ${a.dir === 'up' ? 'au-dessus de' : 'en dessous de'} ${fmtP(a.p, d)}`, body: 'Prix : ' + fmtP(px, d) + ' (' + exName(a.inst) + ')' });
        break;
      }
    }
  }

  // 2) alertes de zones (OB / FVG) sur la paire et l'unité ouvertes en dernier
  const inst = u.inst, tf = u.tf;
  if ((alerts.zt || alerts.z70) && (opts.ob || opts.fvg) && typeof inst === 'string' && INSTRE.test(inst) && TFS[tf]) {
    const cfg = zoneCfg(inst, tf, opts), C = await m1(inst);
    let Z = prev && prev.zc === cfg && Array.isArray(prev.z) ? prev.z.map(z => Object.assign({}, z)) : [];
    if (C && Z.length && prev) for (const c of C) {
      if (c.time * 1000 < since) continue;
      for (const z of Z) {
        if (!(z.top > z.bot)) continue;
        const name = `${z.kind}${z.up ? '+' : '−'} ${z.u}`, rng = fmtP(z.bot, C.dec) + ' – ' + fmtP(z.top, C.dec) + (z.kind === 'OB' && z.q != null ? ' · note ' + z.q + '/10' : '');
        let f; [z.t, f] = step(z.t, touch(z, c)); if (f && alerts.zt) notes.push({ title: `${symName(inst)} : prix dans ${z.kind === 'OB' ? 'l\'' : 'la '}${name}`, body: rng });
        if (z.kind === 'OB') { [z.s7, f] = step(z.s7, deep70(z, c)); if (f && alerts.z70) notes.push({ title: `${symName(inst)} : entrée à 70 % dans l'${name}`, body: rng }) }
      }
    }
    // zones à jour pour le prochain passage (une zone traversée à plus de 70 % disparaît, comme dans l'appli)
    try {
      const B = await mk.bars(inst, tf, 1000); let fresh = zonesOf(B, opts, tf, 12, true);
      const H = opts.mtf && TFS[opts.mtf] && TFS[opts.mtf][1] > TFS[tf][1] ? opts.mtf : null;
      if (H) { try { fresh = fresh.concat(zonesOf(await mk.bars(inst, H, 400), opts, H, 8)) } catch (e) { log('unité supérieure ' + inst + ' ' + H + ' : ' + e.message) } }
      const last = C && C.length ? C[C.length - 1] : B[B.length - 1], old = new Map(Z.map(z => [z.k, z]));
      Z = fresh.map(z => {
        const o = old.get(z.k); if (o) return Object.assign(z, { t: o.t, s7: o.s7 });
        const c = last ? { low: last.close, high: last.close } : null; // première vue : prix actuel dedans = pas d'alerte avant d'être ressorti
        return Object.assign(z, { t: c && touch(z, c) ? 'in' : 'out', s7: c && z.kind === 'OB' && deep70(z, c) ? 'in' : 'out' });
      });
      ns.zc = cfg; ns.z = Z;
    } catch (e) { log('zones ' + inst + ' ' + tf + ' : ' + e.message); ns.zc = prev ? prev.zc || '' : ''; ns.z = Z }
  }
  return { notes, fired, st: ns };
}

module.exports = { evaluate, lineAt, zonesOf, step, TFS, MXTF, INSTRE, isMX, asset, symName };
