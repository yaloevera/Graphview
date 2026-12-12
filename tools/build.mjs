// Construit le dossier dist/ mis en ligne sur Firebase Hosting :
// index.html compressé (code JS, CSS et HTML minifiés), le reste copié tel quel (dont stats.html, la page d'analyse du paper trading).
// Les fonctions envoyées au Web Worker des prévisions (track, findOB, findFVG, FCcore)
// sont transmises par leur code source et s'appellent par leur nom : keep_fnames les garde intactes.
// Usage : node tools/build.mjs   (avec html-minifier-terser installé)
import { minify } from "html-minifier-terser";
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync } from "node:fs";
const out = "dist";
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const f of ["manifest.webmanifest", "sw.js", "stats.html", "icons", "data", "vendor"]) if (existsSync(f)) cpSync(f, `${out}/${f}`, { recursive: true });
const src = readFileSync("index.html", "utf8");
const terser = { ecma: 2020, keep_fnames: true, keep_classnames: true, mangle: { keep_fnames: true, keep_classnames: true }, compress: { keep_fnames: true, keep_classnames: true, passes: 1 }, format: { comments: false } };
const html = await minify(src, {
  collapseWhitespace: true, conservativeCollapse: true, removeComments: true,
  minifyCSS: true, minifyJS: terser,
});
writeFileSync(`${out}/index.html`, html);
console.log(`index.html : ${src.length} → ${html.length} octets`);
