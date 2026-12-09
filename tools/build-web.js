// Builds the static web client into dist/web (used by GitHub Pages and Cloudflare).
//   node tools/build-web.js [defaultServerUrl]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist', 'web');
const server = process.argv[2] || '';
fs.rmSync(OUT, { recursive: true, force: true });
const copy = (src, dst) => fs.cpSync(path.join(ROOT, src), path.join(OUT, dst), { recursive: true });
copy('client', '.');
copy('shared', 'shared');
copy('assets/models', 'assets/models');
copy('assets/audio/bank.bin', 'assets/audio/bank.bin');
copy('node_modules/three/build/three.module.js', 'three/build/three.module.js');
copy('node_modules/three/build/three.core.js', 'three/build/three.core.js');
copy('node_modules/three/examples/jsm/loaders/GLTFLoader.js', 'three/examples/jsm/loaders/GLTFLoader.js');
copy('node_modules/three/examples/jsm/utils', 'three/examples/jsm/utils');
// default game server for this build ("" = same host as the page)
fs.writeFileSync(path.join(OUT, 'config.json'), JSON.stringify({ server }));
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
let n = 0; (function count(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) f.isDirectory() ? count(path.join(d, f.name)) : n++; })(OUT);
console.log(`dist/web built (${n} files), default server: ${server || 'same host'}`);
