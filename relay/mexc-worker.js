/* Relais MEXC pour GraphView — Cloudflare Worker (offre gratuite : 100 000 requêtes par jour).
   Le navigateur n'a pas le droit de lire l'API de MEXC depuis un autre site (pas d'autorisation CORS) :
   ce relais la lit à sa place et ajoute l'autorisation, uniquement pour ton site et uniquement pour les données publiques
   de marché (bougies, prix, liste des contrats). Aucune clé, aucun compte MEXC, rien de privé ne passe par ici. */
const ALLOWED = ['https://yaloevera.github.io'];
const PATHS = /^\/api\/v1\/contract\/(kline\/[A-Z0-9]+_USDT|ticker|detail|funding_rate\/[A-Z0-9]+_USDT)$/;
export default {
  async fetch(req) {
    const url = new URL(req.url), origin = req.headers.get('Origin') || '';
    const ok = ALLOWED.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    const cors = { 'Access-Control-Allow-Origin': ok ? origin : ALLOWED[0], 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Vary': 'Origin' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'GET' || !ok || !PATHS.test(url.pathname)) return new Response('Accès refusé', { status: 403, headers: cors });
    const live = url.pathname.startsWith('/api/v1/contract/kline/') && !url.searchParams.get('end');
    const r = await fetch('https://contract.mexc.com' + url.pathname + url.search, {
      headers: { 'User-Agent': 'graphview-relay', 'Accept': 'application/json' },
      cf: { cacheTtl: live ? 5 : url.pathname.endsWith('detail') ? 3600 : 10, cacheEverything: true }
    });
    const h = new Headers(cors);
    h.set('Content-Type', 'application/json; charset=utf-8');
    h.set('Cache-Control', 'public, max-age=5');
    return new Response(r.body, { status: r.status, headers: h });
  }
};
