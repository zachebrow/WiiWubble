# Re-implements wii/source/world.c with C integer rules (uint32 wraparound, arithmetic >> on int)
# and compares it with shared/world.js over the whole map. Run: python tools/check_world_port.py
import json, subprocess, sys
M = 0xffffffff
def h(x, y, s):
    v = ((s * 2654435761) ^ (x * 374761393) ^ (y * 668265263)) & M
    v = ((v ^ (v >> 13)) * 1274126177) & M
    return v ^ (v >> 16)
def vn(x, y, sh, s):
    S = 1 << sh; cx, cy = x >> sh, y >> sh
    tx = ((x & (S - 1)) << 8) >> sh; ty = ((y & (S - 1)) << 8) >> sh
    tx = (tx * tx * (768 - 2 * tx)) >> 16; ty = (ty * ty * (768 - 2 * ty)) >> 16
    L = lambda a, b: h(a, b, s) & 255
    a, b, c, d = L(cx, cy), L(cx + 1, cy), L(cx, cy + 1), L(cx + 1, cy + 1)
    ab = a + (((b - a) * tx) >> 8); cd = c + (((d - c) * tx) >> 8)
    return ab + (((cd - ab) * ty) >> 8)
def elev(x, y, s):
    e = (vn(x, y, 6, s) * 8 + vn(x, y, 5, s + 1) * 4 + vn(x, y, 4, s + 2) * 2 + vn(x, y, 3, s + 3)) // 15
    half = 192; dx, dy = x - half, y - half
    d = (dx * dx + dy * dy) * 256 // (half * half)
    e = e + 30 - ((d * d) >> 8)
    return max(0, min(255, e))
seed = 1337
py = [elev(x, y, seed) for y in range(0, 384, 3) for x in range(0, 384, 3)] + [h(x, y, seed + 7) for y in range(-5, 400, 37) for x in range(-5, 400, 41)]
js = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', """
import * as W from './shared/world.js'; const o=[];
for (let y=0;y<384;y+=3) for (let x=0;x<384;x+=3) o.push(W.elevation(x,y,1337));
for (let y=-5;y<400;y+=37) for (let x=-5;x<400;x+=41) o.push(W.hash(x,y,1344));
console.log(JSON.stringify(o));"""]))
bad = sum(1 for a, b in zip(py, js) if a != b)
print(f'{len(py)} values compared, {bad} differ'); sys.exit(1 if bad else 0)
