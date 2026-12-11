#!/usr/bin/env node
/* Copie la détection SMC (findOB, track, findFVG, obScore) de index.html vers functions/smc.js,
   pour que les alertes du serveur (appli fermée) voient exactement les mêmes OB et FVG que l'appli.
   Lancé automatiquement par le robot de déploiement (.github/workflows/functions.yml) à chaque changement de index.html.
   node tools/sync_smc.js          écrit functions/smc.js
   node tools/sync_smc.js --check  échoue si functions/smc.js n'est plus à jour */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const NAMES = ['findOB', 'track', 'findFVG', 'obScore'];
function extract(name) {
  const m = new RegExp('\\nfunction ' + name + '\\(').exec(html);
  if (!m) throw new Error('fonction ' + name + ' introuvable dans index.html');
  let i = html.indexOf('{', m.index), depth = 0, q = null;
  for (let j = i; j < html.length; j++) {
    const c = html[j];
    if (q) { if (c === '\\') j++; else if (c === q) q = null; continue }
    if (c === '"' || c === "'" || c === '`') q = c;
    else if (c === '/' && html[j + 1] === '/') j = html.indexOf('\n', j);
    else if (c === '/' && html[j + 1] === '*') j = html.indexOf('*/', j) + 1;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return html.slice(m.index + 1, j + 1);
  }
  throw new Error('fin de ' + name + ' introuvable');
}
const out = '/* FICHIER GÉNÉRÉ par tools/sync_smc.js à partir de index.html : ne pas modifier à la main. */\n\'use strict\';\n'
  + NAMES.map(extract).join('\n') + '\nmodule.exports = { ' + NAMES.join(', ') + ' };\n';
const dest = path.join(root, 'functions', 'smc.js');
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : '';
  if (cur !== out) { console.error('functions/smc.js n\'est plus à jour : lancer node tools/sync_smc.js'); process.exit(1) }
  console.log('functions/smc.js à jour');
} else { fs.writeFileSync(dest, out); console.log('functions/smc.js écrit (' + NAMES.join(', ') + ')') }
