/* Bougies OKX et MEXC lues par le serveur (pas de problème CORS ici, donc pas besoin du relais MEXC).
   Un cache par passage évite de relire la même paire pour chaque utilisateur. */
'use strict';
const { TFS, MXTF, isMX, asset } = require('./core');
const OKX = 'https://www.okx.com/api/v5/', MEXC = 'https://contract.mexc.com/api/v1/contract/';

async function getJSON(url, ms = 9000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal, headers: { accept: 'application/json' } }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json() }
  catch (e) { throw new Error(e.name === 'AbortError' ? 'délai dépassé' : e.message) } finally { clearTimeout(t) }
}
const decs = s => { const p = String(s).split('.')[1]; return p ? p.replace(/0+$/, '').length : 0 };
const ok = b => Number.isFinite(b.time) && Number.isFinite(b.open) && Number.isFinite(b.high) && Number.isFinite(b.low) && Number.isFinite(b.close);
const merge = a => { const m = new Map(); for (const b of a) m.set(b.time, b); return [...m.values()].sort((x, y) => x.time - y.time) };

async function okx(path) { const j = await getJSON(OKX + path); if (j.code !== '0') throw new Error('OKX ' + j.code + ' ' + (j.msg || '')); return j.data }
function okxRows(rows) { let d = 0; const out = rows.map(r => { d = Math.max(d, decs(r[1]), decs(r[2]), decs(r[3]), decs(r[4])); return { time: Math.floor(+r[0] / 1000), open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[6] } }).filter(ok).reverse(); out.dec = d; return out }
async function mexc(sym, interval, start, end) {
  const j = await getJSON(MEXC + 'kline/' + sym + '?interval=' + interval + (start ? '&start=' + start : '') + '&end=' + end);
  if (!j.success) throw new Error('MEXC ' + (j.message || j.code)); const d = j.data, out = []; let dc = 0;
  if (d && Array.isArray(d.time)) for (let i = 0; i < d.time.length; i++) { const b = { time: +d.time[i], open: +d.open[i], high: +d.high[i], low: +d.low[i], close: +d.close[i], volume: +d.vol[i] }; if (ok(b)) { out.push(b); dc = Math.max(dc, decs(d.open[i]), decs(d.close[i]), decs(d.high[i]), decs(d.low[i])) } }
  out.dec = dc; return out;
}

function market(log = () => { }) {
  const cache = new Map(), once = (k, f) => { if (!cache.has(k)) cache.set(k, f()); return cache.get(k) };
  /* bougies de 1 minute des 20 dernières minutes ; MEXC injoignable : même actif sur OKX (prix très proche) */
  const m1 = inst => once('m1|' + inst, async () => {
    if (isMX(inst)) {
      try { const now = Math.floor(Date.now() / 1000); return await mexc(inst.slice(5), 'Min1', now - 20 * 60, now) }
      catch (e) { log('MEXC 1 min ' + inst + ' : ' + e.message + ' → OKX'); return m1(asset(inst)) }
    }
    return okxRows(await okx('market/candles?instId=' + inst + '&bar=1m&limit=20'));
  });
  /* bougies pour la détection, comme l'appli : OKX 300 récentes + historique par 100 ; MEXC jusqu'à 2 000 d'un coup */
  const bars = (inst, tf, n) => once('b|' + inst + '|' + tf + '|' + n, async () => {
    if (isMX(inst)) { const B = await mexc(inst.slice(5), MXTF[tf], 0, Math.floor(Date.now() / 1000)); const o = B.slice(-Math.max(n, 600)); o.dec = B.dec; return o }
    let B = okxRows(await okx('market/candles?instId=' + inst + '&bar=' + TFS[tf][0] + '&limit=300'));
    const dec = B.dec;
    for (let k = 0; B.length && B.length < n && k < 10; k++) {
      const m = okxRows(await okx('market/history-candles?instId=' + inst + '&bar=' + TFS[tf][0] + '&after=' + B[0].time * 1000 + '&limit=100'));
      if (!m.length) break; B = merge(m.concat(B));
    }
    B.dec = dec; return B;
  });
  return { m1, bars };
}
module.exports = { market, getJSON };
