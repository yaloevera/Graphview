// Vérification du site en ligne (lancée par .github/workflows/verif-en-ligne.yml après chaque mise en ligne).
// Contrôle : en-têtes de sécurité, chargement de l'appli sans erreur ni blocage CSP, fenêtre de connexion Google,
// règles Firestore (un visiteur non connecté ne lit rien). Usage : node tools/verif_en_ligne.mjs https://graphview-smc-pat.web.app
import { chromium } from 'playwright';
import { appendFileSync } from 'node:fs';
const SITE = (process.argv[2] || 'https://graphview-smc-pat.web.app').replace(/\/$/, '');
const KEY = 'AIzaSyBoWl7vNFB30UqQpxsz3MXsrdSCVn1k2KQ', FS = 'https://firestore.googleapis.com/v1/projects/graphview-smc-pat/databases/(default)/documents/';
const res = [], ok = (c, m, d = '') => { res.push({ c: !!c, m, d: String(d).slice(0, 300) }); console.log((c ? 'OK     ' : 'ÉCHEC  ') + m + (d ? ' — ' + d : '')) };

// 1. en-têtes
const h = (await fetch(SITE + '/')).headers;
for (const k of ['content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'strict-transport-security', 'cross-origin-opener-policy'])
  ok(h.get(k), 'En-tête ' + k, h.get(k) || 'absent');
for (const f of ['/sw.js', '/vendor/lightweight-charts-4.2.3.js', '/manifest.webmanifest', '/icons/icon-192.png']) { const r = await fetch(SITE + f); ok(r.ok, 'Fichier ' + f, r.status) }
for (const f of ['/firebase.json', '/firestore.rules', '/functions/index.js', '/.git/config', '/tools/build.mjs', '/relay/mexc-worker.js']) { const r = await fetch(SITE + f); const t = await r.text(); ok(!r.ok || /<title>ObsiTX/.test(t), 'Fichier interne non exposé ' + f, r.status) }

// 2. règles Firestore vues de l'extérieur (sans connexion)
for (const p of ['users/test/kv/a', 'users/test/dw/a', 'pushState/test', 'srv/guard']) { const r = await fetch(FS + p + '?key=' + KEY); ok(r.status === 403, 'Firestore refuse la lecture anonyme de ' + p, r.status) }
{ const r = await fetch(FS + 'users/test/kv/a?key=' + KEY, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { v: { stringValue: 'x' } } }) }); ok(r.status === 403, 'Firestore refuse l\'écriture anonyme', r.status) }

// 3. appli dans un vrai navigateur
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1400, height: 850 } }), p = await ctx.newPage(), errs = [], csp = [];
await p.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.log('CSP-VIOLATION ' + e.violatedDirective + ' ' + e.blockedURI)));
p.on('console', m => { const t = m.text(); if (t.startsWith('CSP-VIOLATION') || /Content Security Policy/i.test(t)) csp.push(t); else if (m.type() === 'error') errs.push(t) });
p.on('pageerror', e => errs.push('pageerror: ' + e.message));
await p.goto(SITE + '/', { waitUntil: 'load' }); await p.waitForTimeout(8000);
const st = await p.evaluate(() => ({ title: document.title, lw: typeof LightweightCharts, acct: !document.getElementById('acct').hidden, canv: document.querySelectorAll('canvas').length, sw: !!navigator.serviceWorker.controller }));
ok(st.title === 'ObsiTX' || /\/USDT/.test(st.title), 'Titre de la page (nom ou prix en direct)', st.title);
ok(st.lw === 'object', 'Bibliothèque du graphique chargée');
ok(st.canv > 2, 'Graphique dessiné', st.canv + ' canvas');
ok(st.acct, 'Module de connexion Firebase chargé');
await p.screenshot({ path: 'verif-appli.png' });
// fenêtre de connexion Google (on vérifie qu'elle s'ouvre sur Google, sans se connecter)
let w = null;
if (st.acct) { await p.click('#acctBtn', { timeout: 5000 }).catch(() => { }); await p.waitForTimeout(400);
  const pop = p.waitForEvent('popup', { timeout: 15000 }).catch(() => null);
  await p.click('#lgGoogle', { timeout: 5000 }).catch(() => { }); w = await pop }
if (w) { await w.waitForLoadState('domcontentloaded').catch(() => { }); await w.waitForTimeout(4000); ok(/accounts\.google\.com|firebaseapp\.com\/__\/auth\/handler/.test(w.url()), 'Fenêtre de connexion Google ouverte', w.url().split('?')[0]) }
else ok(false, 'Fenêtre de connexion Google ouverte', 'aucune fenêtre');
ok(p.frames().some(f => /firebaseapp\.com\/__\/auth\/iframe/.test(f.url())), 'Iframe de connexion Firebase chargée', p.frames().map(f => f.url().split('?')[0]).join(' | '));
const lgErr = await p.evaluate(() => { const e = document.getElementById('lgErr'); return e && !e.hidden ? e.textContent : '' });
ok(!lgErr, 'Pas d\'erreur de connexion affichée', lgErr);
ok(!csp.length, 'Aucun blocage CSP', csp.join(' | '));
ok(!errs.filter(e => !/Failed to load resource|ERR_|WebSocket|Cross-Origin-Opener-Policy policy would block the window\.closed/.test(e)).length, 'Aucune erreur JavaScript (hors réseau des plateformes)', errs.filter(e => !/Failed to load resource|ERR_|WebSocket|window\.closed/.test(e)).join(' | '));
await b.close();

const bad = res.filter(r => !r.c);
const md = `## Vérification de ${SITE}\n\n${bad.length ? '❌ ' + bad.length + ' problème(s)' : '✅ Tout est bon'} (${res.length} contrôles)\n\n` + res.map(r => `- ${r.c ? '✅' : '❌'} ${r.m}${r.d ? ' — `' + r.d.replace(/`/g, "'") + '`' : ''}`).join('\n') + '\n';
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
process.exit(bad.length ? 1 : 0);
