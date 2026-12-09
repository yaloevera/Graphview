/* Test de bout en bout du serveur avec l'émulateur Firestore (pas lancé par le robot) :
   java -jar cloud-firestore-emulator-*.jar --host 127.0.0.1 --port 8080   puis   node test/emulateur.test.js
   Les plateformes (OKX) et l'envoi des notifications (FCM) sont simulés. */
'use strict';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = 'graphview-smc-pat';
const assert = require('assert'), path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++ };
// envoi simulé
const sent = [];
const msgPath = require.resolve('firebase-admin/messaging', { paths: [path.join(__dirname, '..')] });
require.cache[msgPath] = { id: msgPath, filename: msgPath, loaded: true, exports: { getMessaging: () => ({ sendEach: async m => { sent.push(...m); return { responses: m.map(x => x.token === 'perime' ? { success: false, error: { code: 'messaging/registration-token-not-registered' } } : { success: true }) } } }) } };
// OKX simulé : bougies de 1 minute dont on règle le plus haut
let HIGH = 99500, LOW = 99000;
global.fetch = async url => {
  const now = Date.now(), rows = [];
  for (let k = 0; k < 20; k++) { const t = Math.floor(now / 60000) * 60000 - k * 60000; rows.push([String(t), '99200.0', String(k < 2 ? HIGH : 99500), String(k < 2 ? LOW : 99000), '99300.0', '1', '1', '1', '1']) }
  return { ok: true, json: async () => ({ code: '0', data: /bar=1m/.test(url) ? rows : [] }) };
};
const fns = require('../index.js');
const { getFirestore } = require('firebase-admin/firestore'), db = getFirestore();
const BTC = 'BTC-USDT-SWAP', U = db.collection('users').doc('u1'), kv = (k, v) => U.collection('kv').doc(k).set({ v: JSON.stringify(v), u: Date.now(), del: false });
const run = () => fns.alertes.run({});
const alertsNow = async () => JSON.parse((await U.collection('kv').doc('alerts').get()).data().v);

(async () => {
  await fetch; await Promise.all((await db.recursiveDelete(db.collection('users')).catch(() => { }), [db.recursiveDelete(db.collection('pushState')), db.recursiveDelete(db.collection('srv'))]));
  await U.collection('push').doc('d1').set({ t: 'jeton1', tz: 3600, at: new Date() });
  await U.collection('push').doc('d2').set({ t: 'perime', tz: 3600, at: new Date(0) });
  await kv('alerts', { list: [{ id: 'a1', inst: BTC, p: 100000, dir: 'up', on: true }], zt: false, z70: false });
  await kv('inst', BTC); await kv('tf', '15m');

  await run();
  ok(sent.length === 0, 'premier passage : rien');
  ok((await db.doc('pushState/u1').get()).exists, 'état du serveur créé');

  HIGH = 100100; await run();
  ok(sent.length === 2 && sent[0].data.title.startsWith('BTC/USDT au-dessus de 100'), 'alerte envoyée aux 2 appareils : ' + JSON.stringify(sent.map(s => s.data.title)));
  ok(sent[0].webpush.headers.Urgency === 'high' && sent[0].data.url === 'https://yaloevera.github.io/Graphview/', 'message web push');
  ok(!(await U.collection('push').doc('d2').get()).exists, 'jeton périmé supprimé');
  ok((await alertsNow()).list[0].on === false, 'alerte marquée déclenchée dans le compte');
  sent.length = 0; await run();
  ok(sent.length === 0, 'pas de doublon au passage suivant');

  // essai depuis l'appli
  await U.collection('push').doc('d1').set({ test: Date.now() }, { merge: true }); await run();
  ok(sent.length === 1 && sent[0].data.title === 'GraphView : notification d\'essai', 'essai envoyé');
  sent.length = 0; await run(); ok(sent.length === 0, 'essai envoyé une seule fois');

  // appli ouverte et utilisée : le serveur se tait (l'appli prévient elle-même)
  const a = await alertsNow(); a.list.push({ id: 'a2', inst: BTC, p: 98900, dir: 'down', on: true }); await kv('alerts', a);
  await U.collection('live').doc('hb').set({ at: new Date() });
  HIGH = 99500; LOW = 98800; await run();
  ok(sent.length === 0, 'appli ouverte : silence');
  ok((await alertsNow()).list[1].on === true, 'l\'appli garde la main sur l\'alerte');
  await U.collection('live').doc('hb').set({ at: new Date(Date.now() - 10 * 60000) }); await run();
  ok(sent.length === 0, 'et pas d\'envoi en retard pour la même alerte');

  // plafond du budget : pause
  const a3 = await alertsNow(); a3.list.push({ id: 'a3', inst: BTC, p: 98700, dir: 'down', on: true }); await kv('alerts', a3);
  await fns.gardeBudget({ data: { message: { data: Buffer.from(JSON.stringify({ costAmount: 5.2, budgetAmount: 5, currencyCode: 'EUR', budgetDisplayName: 'GraphView' })).toString('base64') } } });
  ok((await db.doc('srv/guard').get()).data().paused === true, 'budget atteint : pause');
  LOW = 98600; await run(); ok(sent.length === 0, 'en pause : aucun envoi');
  await db.doc('srv/guard').delete(); await run();
  ok(sent.length === 1 && /en dessous de 98\s700/.test(sent[0].data.title), 'reprise après suppression de srv/guard : ' + JSON.stringify(sent.map(s => s.data.title)));
  await fns.gardeBudget({ data: { message: { data: Buffer.from(JSON.stringify({ costAmount: 1, budgetAmount: 5 })).toString('base64') } } });
  ok(!(await db.doc('srv/guard').get()).exists, 'sous le budget : pas de pause');
  console.log('OK :', n, 'vérifications');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1) });
