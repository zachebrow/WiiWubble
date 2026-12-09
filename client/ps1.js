// PlayStation 1 look: vertex snapping (wobble), affine texture warp, Gouraud vertex
// lighting, per-vertex fog, 15-bit colour with ordered dithering, low internal resolution.
import * as THREE from 'three';

export const PS1 = {
  uniforms: {
    uSnap: { value: new THREE.Vector2(320, 240) },
    uTime: { value: 0 },
    uLight: { value: new THREE.Color(1, 1, 1) },
    uAmbient: { value: new THREE.Color(0.45, 0.45, 0.5) },
    uSunDir: { value: new THREE.Vector3(0.4, 1, 0.3).normalize() },
    uFogColor: { value: new THREE.Color(0x9ec4e8) },
    uFogNear: { value: 20 }, uFogFar: { value: 45 },
    uClip: { value: new THREE.Vector3(0, 0, 1e9) }, // x, z (world group local), radius
    uDither: { value: 1 },
  },
};

const vert = /* glsl */`
  #include <common>
  uniform vec2 uSnap; uniform float uTime;
  uniform vec3 uLight, uAmbient, uSunDir;
  uniform float uFogNear, uFogFar;
  attribute float wave;
  varying vec3 vCol; varying vec2 vUvW; varying float vW; varying float vFog; varying vec3 vLocal;
  #ifdef USE_COLOR_ATTR
  attribute vec3 color;
  #endif
  uniform vec3 uTint;
  void main() {
    vec3 transformed = position;
    #ifdef HAS_WAVE
      transformed.y += wave * sin(uTime * 1.7 + position.x * 1.3 + position.z * 0.9) * 0.06;
    #endif
    vec4 world = modelMatrix * vec4(transformed, 1.0);
    vLocal = (uWorldInv * world).xyz;
    vec4 mv = viewMatrix * world;
    vec4 clip = projectionMatrix * mv;
    // --- the wobble: snap the vertex to a low-res screen grid ---
    vec2 g = uSnap * 0.5;
    clip.xy = floor(clip.xy / clip.w * g + 0.5) / g * clip.w;
    gl_Position = clip;
    vec3 n = normalize(mat3(modelMatrix) * normal);
    float diff = max(dot(n, uSunDir), 0.0);
    vec3 base = uTint;
    #ifdef USE_COLOR_ATTR
      base *= color;
    #endif
    vCol = base * (uAmbient + uLight * diff);
    #ifdef USE_UV
      vUvW = uv * clip.w; // affine mapping: divide by w later -> PS1 texture swim
    #endif
    vW = clip.w;
    vFog = smoothstep(uFogNear, uFogFar, -mv.z);
  }`;

const frag = /* glsl */`
  uniform vec3 uFogColor; uniform vec3 uClip; uniform float uDither;
  uniform sampler2D map;
  varying vec3 vCol; varying vec2 vUvW; varying float vW; varying float vFog; varying vec3 vLocal;
  float bayer(vec2 p) {
    int x = int(mod(p.x, 4.0)), y = int(mod(p.y, 4.0));
    int i = x + y * 4;
    int m[16] = int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5);
    return float(m[i]) / 16.0 - 0.5;
  }
  void main() {
    if (length(vLocal.xz - uClip.xy) > uClip.z) discard;
    vec3 c = vCol;
    #ifdef USE_MAP
      vec4 t = texture2D(map, vUvW / vW);
      c *= t.rgb * 1.6;
    #endif
    c = mix(c, uFogColor, vFog);
    // 15-bit colour (5 bits per channel) with 4x4 ordered dither
    c += bayer(gl_FragCoord.xy) * uDither / 31.0;
    c = floor(clamp(c, 0.0, 1.0) * 31.0 + 0.5) / 31.0;
    gl_FragColor = vec4(c, 1.0);
  }`;

const worldInv = { value: new THREE.Matrix4() };
PS1.uniforms.uWorldInv = worldInv;

export function ps1Material({ color = 0xffffff, vertexColors = false, map = null, wave = false, side = THREE.FrontSide } = {}) {
  const defines = {};
  if (vertexColors) defines.USE_COLOR_ATTR = '';
  if (map) { defines.USE_MAP = ''; defines.USE_UV = ''; }
  if (wave) defines.HAS_WAVE = '';
  const m = new THREE.ShaderMaterial({
    uniforms: { ...PS1.uniforms, uTint: { value: new THREE.Color(color) }, map: { value: map } },
    vertexShader: vert.replace('#include <common>', '#include <common>\nuniform mat4 uWorldInv;'),
    fragmentShader: frag, defines, side,
  });
  return m;
}

// Swap every material in a loaded model for a PS1 material, keeping its colour.
export function ps1ify(root) {
  root.traverse(o => {
    if (!o.isMesh) return;
    const old = o.material;
    const hasCol = !!o.geometry.attributes.color;
    o.material = ps1Material({ color: old && old.color ? old.color : 0xffffff, vertexColors: hasCol, side: old?.side ?? THREE.FrontSide });
    if (hasCol && old && old.color) o.material.uniforms.uTint.value.set(0xffffff);
  });
  return root;
}

// A 16x16 dirt/grass noise texture for terrain (nearest filtering = chunky texels).
export function noiseTexture() {
  const s = 16, d = new Uint8Array(s * s * 4);
  for (let i = 0; i < s * s; i++) { const v = 150 + ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1 * 105; d.set([v, v, v, 255], i * 4); }
  const t = new THREE.DataTexture(d, s, s); t.magFilter = t.minFilter = THREE.NearestFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true; return t;
}

// Low-res render target, then nearest upscale to the screen.
export class LowRes {
  constructor(renderer, height = 240) {
    this.renderer = renderer; this.height = height;
    this.rt = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: this.rt.texture }));
    this.scene.add(this.quad);
  }
  resize(w, h) {
    const rh = this.height, rw = Math.round(rh * w / h);
    this.rt.setSize(rw, rh);
    PS1.uniforms.uSnap.value.set(rw, rh);
  }
  render(scene, camera) {
    const r = this.renderer;
    r.setRenderTarget(this.rt); r.render(scene, camera);
    r.setRenderTarget(null); r.render(this.scene, this.cam);
  }
}
