/* GraphView : alertes même quand l'appli est fermée.
   - « alertes » : toutes les minutes, relit les alertes de chaque compte qui a activé les notifications sur au moins un appareil,
     vérifie les bougies de 1 minute depuis le passage précédent et envoie une notification (Firebase Cloud Messaging, web push).
   - « gardeBudget » : reçoit les messages du budget Google Cloud ; au plafond, met les alertes en pause (aucune dépense de plus).
   Données (Firestore) :
     users/{uid}/push/{id}  appareils abonnés (écrits par l'appli : jeton, décalage horaire, demande d'essai)
     users/{uid}/live/hb    « l'appli est ouverte et utilisée en ce moment » : le serveur se tait, l'appli prévient elle-même
     users/{uid}/kv/...     réglages synchronisés (alerts, inst, tf, opts2), lus tels quels
     pushState/{uid}        état du serveur entre deux passages (réservé au serveur : les règles ne l'ouvrent à personne)
     srv/guard              { paused: true } = alertes en pause (budget atteint) */
'use strict';
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onMessagePublished } = require('firebase-functions/v2/pubsub');
const { setGlobalOptions, logger } = require('firebase-functions/v2');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');
const { evaluate } = require('./core');
const { market } = require('./market');

const REGION = 'europe-west1'; // Belgique : proche de Pat, et les plateformes (OKX, MEXC) répondent depuis l'Europe
setGlobalOptions({ region: REGION, memory: '256MiB', maxInstances: 1 });
initializeApp();
const db = getFirestore();
const APP = 'https://yaloevera.github.io/Graphview/';
const LIVE_MS = 150000; // appli utilisée il y a moins de 2 min 30 : c'est elle qui prévient
const BAD_TOKEN = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument']);

const kvVal = s => { if (!s.exists) return undefined; const d = s.data(); if (d.del || typeof d.v !== 'string') return undefined; try { return JSON.parse(d.v) } catch (e) { return undefined } };
const ms = v => v && typeof v.toMillis === 'function' ? v.toMillis() : Number.isFinite(v) ? v : 0;

async function send(devs, notes) {
  if (!devs.length || !notes.length) return 0;
  const msgs = [];
  for (const n of notes) for (const d of devs) msgs.push({
    token: d.t,
    data: { title: n.title, body: n.body || '', tag: n.tag || n.title, url: APP },
    webpush: { headers: { Urgency: 'high', TTL: '1800' }, fcmOptions: { link: APP } }
  });
  let okN = 0;
  for (let i = 0; i < msgs.length; i += 500) {
    const part = msgs.slice(i, i + 500), r = await getMessaging().sendEach(part);
    r.responses.forEach((x, j) => {
      if (x.success) { okN++; return }
      const code = x.error && x.error.code, d = devs.find(v => v.t === part[j].token);
      if (BAD_TOKEN.has(code) && d && !d.gone) { d.gone = true; d.ref.delete().catch(() => { }); logger.info('appareil désabonné (jeton périmé)', { id: d.ref.id }) }
      else logger.warn('envoi refusé', { code, msg: x.error && x.error.message });
    });
  }
  return okN;
}

async function runUser(uid, devs, now, mk) {
  const u = db.collection('users').doc(uid), kv = k => u.collection('kv').doc(k), sref = db.collection('pushState').doc(uid);
  const [aS, iS, tS, oS, hS, sS] = await db.getAll(kv('alerts'), kv('inst'), kv('tf'), kv('opts2'), u.collection('live').doc('hb'), sref);
  const st = sS.exists ? sS.data() : null;
  // essais demandés depuis l'appli (bouton « Essai »)
  const tests = Object.assign({}, (st && st.tests) || {}), testNow = [];
  for (const d of devs) { const t = ms(d.test); if (t && t !== tests[d.ref.id] && now - t < 3600000) testNow.push(d); if (t) tests[d.ref.id] = t }
  for (const d of testNow) await send([d], [{ title: 'GraphView : notification d\'essai', body: 'Ça marche ! Tes alertes arriveront ici, même appli fermée.', tag: 'gv-essai' }]);
  // décalage interne de l'appareil (pour les lignes obliques) : celui de l'appareil abonné le plus récent
  const tz = devs.slice().sort((a, b) => ms(b.at) - ms(a.at)).map(d => d.tz).find(Number.isFinite);
  const r = await evaluate({ alerts: kvVal(aS), inst: kvVal(iS), tf: kvVal(tS), opts: kvVal(oS), tz }, st, now, mk, m => logger.warn(m, { uid }));
  const live = now - ms(hS.exists && hS.data().at) < LIVE_MS;
  if (r.notes.length) {
    if (live) logger.info('appli ouverte : alertes laissées à l\'appli', { uid, n: r.notes.length });
    else logger.info('alertes envoyées', { uid, n: r.notes.length, ok: await send(devs, r.notes) });
  }
  // alertes de prix déclenchées : marquées « déclenchée » dans le compte (l'appli l'affiche, et ne la redonne pas)
  if (r.fired.length && !live) await db.runTransaction(async tx => {
    const s = await tx.get(kv('alerts')), v = kvVal(s); if (!v || !Array.isArray(v.list)) return;
    let ch = false; for (const f of r.fired) { const a = v.list.find(x => x && x.id === f.id); if (a && a.on) { a.on = false; if (a.kind === 'line') a.p = f.p; ch = true } }
    if (ch) tx.set(kv('alerts'), { v: JSON.stringify(v), u: Date.now(), del: false });
  });
  await sref.set(Object.assign(r.st, { tests }));
}

exports.alertes = onSchedule({ schedule: 'every 1 minutes', timeZone: 'Etc/UTC', timeoutSeconds: 55, retryCount: 0 }, async () => {
  const now = Date.now(), g = await db.doc('srv/guard').get();
  if (g.exists && g.data().paused) { logger.warn('alertes en pause (plafond du budget atteint) : supprimer srv/guard dans Firestore pour reprendre'); return }
  const snap = await db.collectionGroup('push').get(), by = new Map();
  for (const d of snap.docs) {
    const p = d.ref.parent.parent; if (!p || p.parent.id !== 'users') continue; // seulement users/{uid}/push/{id}
    const v = d.data(); if (typeof v.t !== 'string' || !v.t) continue;
    if (!by.has(p.id)) by.set(p.id, []); by.get(p.id).push(Object.assign({ ref: d.ref }, v));
  }
  const mk = market(m => logger.warn(m));
  for (const [uid, devs] of by) { try { await runUser(uid, devs, now, mk) } catch (e) { logger.error('passage impossible', { uid, err: e.stack || String(e) }) } }
});

/* Plafond de dépenses : le budget Google Cloud publie son état sur le sujet Pub/Sub « budget-alertes » (à relier dans la console, voir README).
   Quand le coût atteint le budget : pause des alertes (srv/guard) et, si le compte de service le permet, pause de la tâche planifiée elle-même. */
exports.gardeBudget = onMessagePublished({ topic: 'budget-alertes', retry: false }, async ev => {
  let d = {}; try { d = ev.data.message.json || {} } catch (e) { logger.warn('message du budget illisible'); return }
  const cost = +d.costAmount, budget = +d.budgetAmount;
  await db.doc('srv/budget').set({ cost, budget, cur: d.currencyCode || '', name: d.budgetDisplayName || '', at: Date.now() }, { merge: true });
  if (!(budget > 0) || !(cost >= budget)) return;
  await db.doc('srv/guard').set({ paused: true, at: Date.now(), cost, budget }, { merge: true });
  logger.warn('plafond atteint : alertes en pause', { cost, budget });
  try {
    const { GoogleAuth } = require('google-auth-library'), auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
    const project = await auth.getProjectId(), client = await auth.getClient();
    await client.request({ url: `https://cloudscheduler.googleapis.com/v1/projects/${project}/locations/${REGION}/jobs/firebase-schedule-alertes-${REGION}:pause`, method: 'POST' });
    logger.warn('tâche planifiée mise en pause');
  } catch (e) { logger.warn('pause de la tâche planifiée impossible (les alertes restent coupées par srv/guard)', { err: e.message }) }
});

