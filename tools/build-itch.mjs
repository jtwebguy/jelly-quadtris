// Builds a self-contained zip for itch.io (HTML5 game, index.html at the root).
// three.js and the Fredoka font are bundled so nothing loads from a CDN.
//   npm install && npm run build:itch   ->   dist/jelly-quadtris-itch.zip
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist', 'itch');
const zip = join(root, 'dist', 'jelly-quadtris-itch.zip');
const nm = join(root, 'node_modules');
if (!existsSync(join(nm, 'three'))) throw new Error('Run `npm install` first.');

rmSync(out, { recursive: true, force: true });
rmSync(zip, { force: true });
mkdirSync(out, { recursive: true });

cpSync(join(root, 'src'), join(out, 'src'), { recursive: true });
cpSync(join(root, 'style.css'), join(out, 'style.css'));

// three.js: the core module plus the two addons the game uses
const three = join(nm, 'three');
const v3 = join(out, 'vendor', 'three');
cpSync(join(three, 'build', 'three.module.js'), join(v3, 'build', 'three.module.js'));
for (const f of ['geometries/RoundedBoxGeometry.js', 'environments/RoomEnvironment.js']) {
  cpSync(join(three, 'examples', 'jsm', f), join(v3, 'examples', 'jsm', f));
}
cpSync(join(three, 'LICENSE'), join(v3, 'LICENSE'));

// Fredoka (SIL Open Font License)
const font = join(nm, '@fontsource', 'fredoka');
const vf = join(out, 'vendor', 'fredoka');
let css = '';
for (const w of [400, 600, 700]) {
  const file = `fredoka-latin-${w}-normal.woff2`;
  cpSync(join(font, 'files', file), join(vf, file));
  css += `@font-face{font-family:'Fredoka';font-style:normal;font-weight:${w};font-display:swap;src:url(${file}) format('woff2');}\n`;
}
writeFileSync(join(vf, 'fredoka.css'), css);
cpSync(join(font, 'LICENSE'), join(vf, 'LICENSE'));

// index.html: local import map + local font
let html = readFileSync(join(root, 'index.html'), 'utf8');
html = html
  .replace(/\s*<link rel="preconnect"[^>]*>/g, '')
  .replace(/<link href="https:\/\/fonts\.googleapis\.com[^>]*>/, '<link rel="stylesheet" href="vendor/fredoka/fredoka.css">')
  .replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/three@[\d.]+\/build\/three\.module\.js/, './vendor/three/build/three.module.js')
  .replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/three@[\d.]+\/examples\/jsm\//, './vendor/three/examples/jsm/');
if (/jsdelivr|googleapis/.test(html)) throw new Error('index.html still references a CDN');
writeFileSync(join(out, 'index.html'), html);

execFileSync('zip', ['-qr', '-X', zip, '.'], { cwd: out });
console.log('Built', zip);
