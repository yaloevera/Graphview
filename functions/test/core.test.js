/* Tests de la logique des alertes serveur (sans réseau) : node test/core.test.js
   Bougies réelles : BTC 15 min, passage des 100 000 $ (tirées des marques d'entraînement de Pat). */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const { evaluate, lineAt, zonesOf } = require('../core');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++ };
const M = 60000, T0 = Date.UTC(2026, 11, 9, 8, 0) ; // 9 déc. 2026 08:00 UTC
const c1 = (tMs, o, h, l, c) => ({ time: tMs / 1000, open: o, high: h, low: l, close: c });
const mkOf = (m1map, bars) => ({ m1: async i => { const v = m1map[i]; if (!v) throw new Error('pas de données'); v.dec = 1; return v }, bars: async () => bars });
const BTC = 'BTC-USDT-SWAP';

(async () => {
  // 1) premier passage : rien n'est envoyé, l'état démarre
  let al = { list: [{ id: 'a1', inst: BTC, p: 100000, dir: 'up', on: true }] };
  let r = await evaluate({ alerts: al }, null, T0, mkOf({ [BTC]: [c1(T0 - M, 99000, 100500, 98900, 100200)] }));
  ok(r.notes.length === 0 && r.st.lt === T0, 'premier passage silencieux');

  // 2) mèche au-dessus du niveau entre deux passages (clôture en dessous) : alerte une fois
  const st1 = r.st;
  r = await evaluate({ alerts: al }, st1, T0 + M, mkOf({ [BTC]: [c1(T0 - M, 1, 1, 1, 1), c1(T0, 99500, 100050, 99400, 99800)] }));
  ok(r.notes.length === 1 && /au-dessus de 100\s000,0/.test(r.notes[0].title), 'mèche au-dessus vue : ' + JSON.stringify(r.notes));
  ok(r.fired[0].id === 'a1', 'alerte marquée déclenchée');
  // 3) passage suivant, même alerte encore « on » (l'appli n'a pas encore reçu la mise à jour) : pas de doublon
  r = await evaluate({ alerts: al }, r.st, T0 + 2 * M, mkOf({ [BTC]: [c1(T0 + M, 100100, 100300, 100000, 100200)] }));
  ok(r.notes.length === 0, 'jamais deux fois la même alerte');

  // 4) alerte créée pendant la minute en cours : cette minute est laissée à l'appli (ouverte à ce moment-là)
  al = { list: [{ id: 'a2', inst: BTC, p: 98000, dir: 'down', on: true, at: T0 + 30000 }] };
  r = await evaluate({ alerts: al }, { lt: T0 }, T0 + M, mkOf({ [BTC]: [c1(T0, 98500, 98600, 97900, 98400)] }));
  ok(r.notes.length === 0, 'minute de création ignorée');
  r = await evaluate({ alerts: al }, r.st, T0 + 2 * M, mkOf({ [BTC]: [c1(T0, 98500, 98600, 97900, 98400), c1(T0 + M, 98400, 98450, 97990, 98100)] }));
  ok(r.notes.length === 1 && /en dessous de 98\s000,0/.test(r.notes[0].title), 'en dessous ensuite');

  // 5) longue coupure : on ne remonte pas plus de 15 minutes
  al = { list: [{ id: 'a3', inst: BTC, p: 101000, dir: 'up', on: true }] };
  r = await evaluate({ alerts: al }, { lt: T0 - 3600 * 1000 }, T0, mkOf({ [BTC]: [c1(T0 - 40 * M, 1, 101500, 1, 1), c1(T0 - M, 100000, 100100, 99900, 100000)] }));
  ok(r.notes.length === 0, 'vieille mèche ignorée');

  // 6) ligne oblique : niveau suivi dans le temps (décalage interne de l'appareil pris en compte)
  const tz = 7200, ta = T0 / 1000 - 3600 + tz, tb = T0 / 1000 + tz; // la ligne monte de 99 000 à 100 000 en une heure
  ok(Math.abs(lineAt({ a: { t: ta, p: 99000 }, b: { t: tb, p: 100000 }, ext: 'line' }, tb + 3600) - 101000) < 1e-6, 'ligne prolongée');
  al = { list: [{ id: 'l1', kind: 'line', ext: 'line', inst: BTC, a: { t: ta, p: 99000 }, b: { t: tb, p: 100000 }, p: 100000, dir: 'up', on: true }] };
  r = await evaluate({ alerts: al, tz }, { lt: T0 + 10 * M }, T0 + 11 * M, mkOf({ [BTC]: [c1(T0 + 10 * M, 100100, 100160, 100050, 100150)] }));
  ok(r.notes.length === 0, 'sous la ligne (à 100 167–100 183)');
  r = await evaluate({ alerts: al, tz }, r.st, T0 + 12 * M, mkOf({ [BTC]: [c1(T0 + 11 * M, 100150, 100200, 100140, 100190)] }));
  ok(r.notes.length === 1 && /a croisé ta ligne vers le haut/.test(r.notes[0].title) && Math.abs(r.fired[0].p - 100183.33) < 1, 'ligne croisée : ' + JSON.stringify(r));
  // sans décalage (tz = 0), la ligne serait 2 h plus haut : pas d'alerte → le décalage compte bien
  r = await evaluate({ alerts: al, tz: 0 }, { lt: T0 + 11 * M }, T0 + 12 * M, mkOf({ [BTC]: [c1(T0 + 11 * M, 100150, 100200, 100140, 100190)] }));
  ok(r.notes.length === 0, 'décalage pris en compte');

  // 7) MEXC
  al = { list: [{ id: 'm1', inst: 'mexc:SOL_USDT', p: 200, dir: 'up', on: true }] };
  r = await evaluate({ alerts: al }, { lt: T0 }, T0 + M, mkOf({ 'mexc:SOL_USDT': [c1(T0, 199, 200.5, 198, 199.5)] }));
  ok(r.notes.length === 1 && r.notes[0].title === 'SOL/USDT au-dessus de 200,0' && /MEXC/.test(r.notes[0].body), 'MEXC : ' + JSON.stringify(r.notes));
  // données indisponibles : pas d'erreur, pas d'alerte, réessai au passage suivant
  r = await evaluate({ alerts: al }, { lt: T0 }, T0 + M, mkOf({}));
  ok(r.notes.length === 0 && !r.st.fired.m1, 'plateforme muette : réessai plus tard');

  // 8) zones sur bougies réelles
  const f = path.join(__dirname, 'bougies-100k-15m.json');
  if (fs.existsSync(f)) {
    const s = JSON.parse(fs.readFileSync(f, 'utf8'));
    const B = s.bougies_t_o_h_l_c.map(([t, o, h, l, c]) => ({ time: t, open: o, high: h, low: l, close: c, volume: 0 }));
    const opts = { ob: true, fvg: true, obs: 0.8, fvgMin: 0.6, len: 5 };
    const Z = zonesOf(B, opts, '15m', 12);
    ok(Z.length > 0, 'zones trouvées : ' + Z.length);
    const last = B[B.length - 1].close, z = Z.filter(z => z.kind === 'OB').sort((a, b) => Math.abs((a.top + a.bot) / 2 - last) - Math.abs((b.top + b.bot) / 2 - last))[0];
    ok(z, 'un OB actif');
    const h = z.top - z.bot, out = z.up ? z.top + 3 * h : z.bot - 3 * h, edge = z.up ? z.top - 0.1 * h : z.bot + 0.1 * h, d75 = z.up ? z.top - 0.72 * h : z.bot + 0.72 * h;
    const cnd = (t, p) => c1(t, p, p, p, p), u = { alerts: { list: [], zt: true, z70: true }, inst: BTC, tf: '15m', opts };
    const mk = m => ({ m1: async () => { m.dec = 1; return m }, bars: async () => B });
    r = await evaluate(u, null, T0, mk([cnd(T0 - M, out)]));
    ok(r.notes.length === 0 && r.st.z.length === Z.length && r.st.z.every(q => q.t === 'out'), 'zones mémorisées, prix dehors');
    r = await evaluate(u, r.st, T0 + M, mk([cnd(T0, edge)]));
    ok(r.notes.length === 1 && r.notes[0].title.startsWith('BTC/USDT : prix dans l\'OB' + (z.up ? '+' : '−') + ' 15m'), 'entrée dans l\'OB : ' + JSON.stringify(r.notes));
    ok(/note \d+\/10/.test(r.notes[0].body), 'note de l\'OB dans le message');
    r = await evaluate(u, r.st, T0 + 2 * M, mk([cnd(T0 + M, edge)]));
    ok(r.notes.length === 0, 'pas de répétition');
    r = await evaluate(u, r.st, T0 + 3 * M, mk([cnd(T0 + 2 * M, d75)]));
    ok(r.notes.length === 1 && /entrée à 70 % dans l'OB/.test(r.notes[0].title), '70 % : ' + JSON.stringify(r.notes));
    // zone vue pour la première fois avec le prix déjà dedans : silence, puis alerte après être ressorti et revenu
    r = await evaluate(u, null, T0, mk([cnd(T0 - M, edge)]));
    const sIn = r.st; ok(sIn.z.find(q => q.k === z.k).t === 'in', 'première vue dedans');
    r = await evaluate(u, sIn, T0 + M, mk([cnd(T0, edge)])); ok(r.notes.length === 0, 'toujours dedans : silence');
    r = await evaluate(u, r.st, T0 + 2 * M, mk([cnd(T0 + M, out)])); ok(r.notes.length === 0, 'ressorti');
    r = await evaluate(u, r.st, T0 + 3 * M, mk([cnd(T0 + 2 * M, edge)])); ok(r.notes.length === 1, 'revenu : alerte');
    // réglages changés (autre unité) : on repart de zéro sans alerte
    r = await evaluate(Object.assign({}, u, { tf: '1H' }), r.st, T0 + 4 * M, mk([cnd(T0 + 3 * M, out)]));
    ok(r.notes.length === 0, 'changement d\'unité : silence');
    // alertes de zones décochées : rien
    r = await evaluate(Object.assign({}, u, { alerts: { list: [] } }), sIn, T0 + M, mk([cnd(T0, out)]));
    ok(r.notes.length === 0 && r.st.z.length === 0, 'zones décochées');
  } else console.log('(fichier de marques absent : tests de zones sautés)');
  console.log('OK :', n, 'vérifications');
})().catch(e => { console.error(e); process.exit(1) });
