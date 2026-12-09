// Loads the Blender-made models (assets/models/*.glb). If a model is missing, a simple
// stand-in made of boxes is used so the game still runs.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ps1ify, ps1Material, PS1 } from './ps1.js';

export const MODEL_NAMES = ['tree', 'oak', 'stump', 'rock_copper', 'rock_tin', 'rock_iron', 'rock_coal', 'rock_stone', 'rock_empty',
  'bush', 'bush_empty', 'fish_spot', 'player', 'chicken', 'mudling', 'wolf', 'wall', 'stone_wall', 'floor', 'door', 'fence',
  'campfire', 'bed', 'chest', 'furnace', 'anvil', 'workbench', 'claim', 'grave', 'cursor'];

const cache = {};

function box(w, h, d, color, x = 0, y = 0, z = 0, name) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), ps1Material({ color }));
  m.position.set(x, y, z); if (name) m.name = name; return m;
}
function cone(r, h, color, y) { const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 6), ps1Material({ color })); m.position.y = y; return m; }

function fallback(name) {
  const g = new THREE.Group();
  const rock = c => { g.add(box(0.8, 0.5, 0.7, 0x7a7470, 0, 0.25)); g.add(box(0.25, 0.2, 0.25, c, 0.15, 0.5, 0.1)); g.add(box(0.2, 0.15, 0.2, c, -0.2, 0.4, -0.15)); };
  switch (name) {
    case 'tree': g.add(box(0.2, 0.8, 0.2, 0x6a4420, 0, 0.4)); g.add(cone(0.6, 1.2, 0x2e7a2a, 1.3)); g.add(cone(0.45, 0.9, 0x3a8a32, 1.8)); break;
    case 'oak': g.add(box(0.3, 0.9, 0.3, 0x5a3a18, 0, 0.45)); g.add(box(1.1, 0.9, 1.1, 0x4a7a20, 0, 1.4)); break;
    case 'stump': g.add(box(0.3, 0.25, 0.3, 0x6a4420, 0, 0.12)); break;
    case 'rock_copper': rock(0xd07a40); break; case 'rock_tin': rock(0xc8c8d0); break; case 'rock_iron': rock(0x9a5a40); break;
    case 'rock_coal': rock(0x202020); break; case 'rock_stone': rock(0x9a9a9a); break; case 'rock_empty': g.add(box(0.7, 0.3, 0.6, 0x5a5654, 0, 0.15)); break;
    case 'bush': g.add(box(0.7, 0.5, 0.7, 0x3a7a2a, 0, 0.25)); g.add(box(0.12, 0.12, 0.12, 0xc02050, 0.2, 0.5, 0.1)); g.add(box(0.12, 0.12, 0.12, 0xc02050, -0.15, 0.45, -0.2)); break;
    case 'bush_empty': g.add(box(0.6, 0.4, 0.6, 0x4a6a2a, 0, 0.2)); break;
    case 'fish_spot': { const m = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.04, 4, 8), ps1Material({ color: 0xcfefff })); m.rotation.x = Math.PI / 2; m.position.y = 0.05; g.add(m); break; }
    case 'player': {
      g.add(box(0.36, 0.42, 0.22, 0x3a6ac0, 0, 0.72, 0, 'body'));
      g.add(box(0.26, 0.26, 0.26, 0xf0c090, 0, 1.08, 0, 'head'));
      const arm = (s, n) => { const p = new THREE.Group(); p.name = n; p.position.set(s * 0.25, 0.9, 0); p.add(box(0.1, 0.4, 0.1, 0x3a6ac0, 0, -0.2, 0)); g.add(p); };
      const leg = (s, n) => { const p = new THREE.Group(); p.name = n; p.position.set(s * 0.1, 0.5, 0); p.add(box(0.13, 0.5, 0.13, 0x4a3a2a, 0, -0.25, 0)); g.add(p); };
      arm(1, 'arm_r'); arm(-1, 'arm_l'); leg(1, 'leg_r'); leg(-1, 'leg_l'); break;
    }
    case 'chicken': g.add(box(0.3, 0.25, 0.4, 0xf0f0e0, 0, 0.25)); g.add(box(0.15, 0.15, 0.15, 0xf0f0e0, 0, 0.42, 0.2)); g.add(box(0.06, 0.06, 0.1, 0xf0a020, 0, 0.42, 0.32)); break;
    case 'mudling': g.add(box(0.45, 0.6, 0.35, 0x6a8a3a, 0, 0.4)); g.add(box(0.1, 0.1, 0.05, 0xffee44, 0.1, 0.6, 0.18)); g.add(box(0.1, 0.1, 0.05, 0xffee44, -0.1, 0.6, 0.18)); break;
    case 'wolf': g.add(box(0.35, 0.35, 0.8, 0x808088, 0, 0.45)); g.add(box(0.28, 0.28, 0.35, 0x808088, 0, 0.6, 0.5)); g.add(box(0.08, 0.3, 0.08, 0x606068, 0.12, 0.15, 0.3)); g.add(box(0.08, 0.3, 0.08, 0x606068, -0.12, 0.15, -0.3)); break;
    case 'wall': g.add(box(1, 1.2, 0.2, 0x9a6a3a, 0, 0.6)); break;
    case 'stone_wall': g.add(box(1, 1.3, 0.3, 0x8a8a8a, 0, 0.65)); break;
    case 'floor': g.add(box(1, 0.06, 1, 0xb08050, 0, 0.03)); break;
    case 'door': { const d = new THREE.Group(); d.name = 'leaf'; d.position.x = -0.45; d.add(box(0.9, 1.1, 0.08, 0x7a4a20, 0.45, 0.55, 0)); g.add(d); break; }
    case 'fence': g.add(box(1, 0.08, 0.06, 0x8a5a2a, 0, 0.5)); g.add(box(1, 0.08, 0.06, 0x8a5a2a, 0, 0.25)); g.add(box(0.1, 0.65, 0.1, 0x6a4420, 0.45, 0.32)); g.add(box(0.1, 0.65, 0.1, 0x6a4420, -0.45, 0.32)); break;
    case 'campfire': g.add(box(0.6, 0.1, 0.15, 0x5a3a18, 0, 0.05)); g.add(box(0.15, 0.1, 0.6, 0x5a3a18, 0, 0.1)); { const f = cone(0.2, 0.5, 0xff8030, 0.4); f.name = 'flame'; g.add(f); } break;
    case 'bed': g.add(box(0.8, 0.3, 1.4, 0x8a5a2a, 0, 0.15)); g.add(box(0.75, 0.1, 1.0, 0xb04040, 0, 0.35, 0.15)); g.add(box(0.6, 0.12, 0.3, 0xf0f0f0, 0, 0.35, -0.5)); break;
    case 'chest': g.add(box(0.7, 0.45, 0.5, 0x8a5a2a, 0, 0.22)); g.add(box(0.72, 0.1, 0.52, 0xc0a040, 0, 0.47)); break;
    case 'furnace': g.add(box(0.8, 1.0, 0.8, 0x6a6a6a, 0, 0.5)); g.add(box(0.35, 0.3, 0.05, 0xff6020, 0, 0.35, 0.41)); break;
    case 'anvil': g.add(box(0.3, 0.35, 0.3, 0x303034, 0, 0.17)); g.add(box(0.7, 0.18, 0.3, 0x404048, 0, 0.42)); break;
    case 'workbench': g.add(box(0.9, 0.1, 0.6, 0xa07040, 0, 0.6)); for (const [x, z] of [[.38, .22], [-.38, .22], [.38, -.22], [-.38, -.22]]) g.add(box(0.08, 0.55, 0.08, 0x6a4420, x, 0.28, z)); break;
    case 'claim': g.add(box(0.06, 1.6, 0.06, 0x6a4420, 0, 0.8)); g.add(box(0.5, 0.35, 0.02, 0xd04040, 0.27, 1.4)); break;
    case 'grave': g.add(box(0.5, 0.6, 0.12, 0x8a8a7a, 0, 0.3)); g.add(box(0.6, 0.08, 0.9, 0x5a4a30, 0, 0.04, 0.3)); break;
    case 'cursor': { const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.18), ps1Material({ color: 0xffd84a })); m.position.y = 0.2; g.add(m); break; }
    default: g.add(box(0.5, 0.5, 0.5, 0xff00ff, 0, 0.25));
  }
  return g;
}

export async function loadModels(onProgress) {
  const loader = new GLTFLoader();
  let manifest = [];
  try { manifest = await (await fetch('assets/models/manifest.json')).json(); } catch { /* no Blender export yet */ }
  let done = 0;
  await Promise.all(MODEL_NAMES.map(async name => {
    if (manifest.includes(name)) {
      try { const gltf = await loader.loadAsync(`assets/models/${name}.glb`); cache[name] = ps1ify(gltf.scene); }
      catch (e) { console.warn('model failed', name, e); }
    }
    if (!cache[name]) cache[name] = fallback(name);
    onProgress?.(++done / MODEL_NAMES.length);
  }));
}

export function model(name) {
  const src = cache[name] || (cache[name] = fallback(name));
  const c = src.clone(true);
  // materials are cloned for objects we tint individually (players)
  return c;
}
export function tintPart(obj, partName, color) {
  obj.traverse(o => { if (o.isMesh && (o.name === partName || o.parent?.name === partName)) { o.material = o.material.clone(); for (const k in PS1.uniforms) o.material.uniforms[k] = PS1.uniforms[k]; o.material.uniforms.uTint.value.set(color); o.material.defines = { ...o.material.defines }; delete o.material.defines.USE_COLOR_ATTR; o.material.needsUpdate = true; } });
}
