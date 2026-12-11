/* Relais MEXC pour GraphView — Cloudflare Worker (offre gratuite : 100 000 requêtes par jour).
   Le navigateur n'a pas le droit de lire l'API de MEXC depuis un autre site (pas d'autorisation CORS) :
   ce relais la lit à sa place et ajoute l'autorisation, uniquement pour ton site et uniquement pour les données publiques
   de marché (bougies, prix, liste des contrats). Aucune clé, aucun compte MEXC, rien de privé ne passe par ici. */
// Sites autorisés à utiliser le relais (ajoute ici ton futur domaine s'il change).
const ALLOWED = ['https://yaloevera.github.io', 'https://graphview-smc-pat.web.app', 'https://graphview-smc-pat.firebaseapp.com', 'https://obsitx.pro', 'https://www.obsitx.pro'];
// Seuls ces paramètres sont transmis à MEXC (le reste est ignoré).
const PARAMS = { interval: /^(Min1|Min5|Min15|Min30|Min60|Hour4|Hour8|Day1|Week1|Month1)$/, start: /^\d{1,13}$/, end: /^\d{1,13}$/, symbol: /^[A-Z0-9]+_USDT$/ };
// Limite de débit : au plus 120 requêtes par minute et par adresse IP (compté par serveur Cloudflare, protection d'appoint ;
// la vraie limite se règle dans le tableau de bord Cloudflare, voir LISEZMOI de la PR sécurité).
const LIMIT = 120, WINDOW = 60000, hits = new Map();
function tooMany(ip) {
  const now = Date.now(), h = hits.get(ip);
  if (!h || now - h.t > WINDOW) { hits.set(ip, { t: now, n: 1 }); if (hits.size > 5000) for (const [k, v] of hits) if (now - v.t > WINDOW) hits.delete(k); return false; }
  return ++h.n > LIMIT;
}
const PATHS = /^\/api\/v1\/contract\/(kline\/[A-Z0-9]+_USDT|ticker|detail|funding_rate\/[A-Z0-9]+_USDT)$/;
export default {
  async fetch(req) {
    const url = new URL(req.url), origin = req.headers.get('Origin') || '';
    const ok = ALLOWED.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    const cors = { 'Access-Control-Allow-Origin': ok ? origin : ALLOWED[0], 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Vary': 'Origin' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'GET' || !ok || !PATHS.test(url.pathname)) return new Response('Accès refusé', { status: 403, headers: cors });
    if (tooMany(req.headers.get('CF-Connecting-IP') || 'inconnu')) return new Response('Trop de requêtes, réessaie dans une minute', { status: 429, headers: { ...cors, 'Retry-After': '60' } });
    const q = new URLSearchParams();
    for (const [k, v] of url.searchParams) if (PARAMS[k] && PARAMS[k].test(v)) q.set(k, v);
    const search = q.toString() ? '?' + q : '';
    const live = url.pathname.startsWith('/api/v1/contract/kline/') && !q.get('end');
    const r = await fetch('https://contract.mexc.com' + url.pathname + search, {
      headers: { 'User-Agent': 'graphview-relay', 'Accept': 'application/json' },
      cf: { cacheTtl: live ? 5 : url.pathname.endsWith('detail') ? 3600 : 10, cacheEverything: true }
    });
    const h = new Headers(cors);
    h.set('Content-Type', 'application/json; charset=utf-8');
    h.set('Cache-Control', 'public, max-age=5');
    h.set('X-Content-Type-Options', 'nosniff');
    return new Response(r.body, { status: r.status, headers: h });
  }
};
