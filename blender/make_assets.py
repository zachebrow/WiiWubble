# WiiWubble asset builder. Run headless:
#   blender -b --factory-startup -P blender/make_assets.py -- <repo root>
# Builds every low-poly PS1-style model from code, checks each one for seams,
# renders contact sheets to look at, and exports:
#   assets/models/<name>.glb        (web / Android / Quest)
#   wii/source/models_data.h        (Wii, triangle lists)
#   assets/seam_report.json         (seam check results)
#   assets/renders/*.png            (contact sheets, icons)
import bpy, bmesh, sys, os, json, math, random
from mathutils import Vector, Matrix

ROOT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else os.getcwd()
OUT = os.path.join(ROOT, 'assets', 'models'); os.makedirs(OUT, exist_ok=True)
REN = os.path.join(ROOT, 'assets', 'renders'); os.makedirs(REN, exist_ok=True)
random.seed(7)

def hexcol(h):
    return ((h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255, 1.0)

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)

# ---------------------------------------------------------------- mesh builders (bmesh)
def bm_box(bm, size, loc=(0, 0, 0)):
    r = bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=r['verts'])
    bmesh.ops.translate(bm, vec=Vector(loc), verts=r['verts'])
    return r['verts']

def bm_cone(bm, r1, r2, depth, segs, loc=(0, 0, 0)):
    r = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    bmesh.ops.translate(bm, vec=Vector(loc), verts=r['verts'])
    return r['verts']

def bm_ico(bm, radius, subdiv, loc=(0, 0, 0), scale=(1, 1, 1)):
    r = bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius)
    bmesh.ops.scale(bm, vec=Vector(scale), verts=r['verts'])
    bmesh.ops.translate(bm, vec=Vector(loc), verts=r['verts'])
    return r['verts']

def bm_torus(bm, R, r, seg=10, ring=4, loc=(0, 0, 0)):
    """Closed (manifold) low-poly torus around Z."""
    grid = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        row = []
        for j in range(ring):
            b = 2 * math.pi * j / ring
            p = Vector(((R + r * math.cos(b)) * math.cos(a), (R + r * math.cos(b)) * math.sin(a), r * math.sin(b))) + Vector(loc)
            row.append(bm.verts.new(p))
        grid.append(row)
    for i in range(seg):
        for j in range(ring):
            a, b = grid[i][j], grid[(i + 1) % seg][j]
            c, d = grid[(i + 1) % seg][(j + 1) % ring], grid[i][(j + 1) % ring]
            bm.faces.new((a, b, c, d))
    return [v for row in grid for v in row]

def jitter(verts, amt):
    for v in verts:
        v.co += Vector((random.uniform(-amt, amt), random.uniform(-amt, amt), random.uniform(-amt, amt)))

def part(name, color, build, origin=(0, 0, 0), shade=0.08):
    """Create one object from a bmesh builder; colour goes in a per-corner vertex colour layer
    with a little per-face variation (PS1 style Gouraud colour)."""
    bm = bmesh.new()
    build(bm)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    col = me.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    base = hexcol(color) if isinstance(color, int) else None
    for poly in me.polygons:
        c = base if base else hexcol(color(poly))
        k = 1 + random.uniform(-shade, shade) + (0.06 if poly.normal.z > 0.5 else -0.05 if poly.normal.z < -0.5 else 0)
        for li in poly.loop_indices:
            col.data[li].color = (min(1, c[0] * k), min(1, c[1] * k), min(1, c[2] * k), 1)
    me.color_attributes.active_color = col
    mat = bpy.data.materials.get('ps1') or bpy.data.materials.new('ps1')
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    # move origin (pivot) for animated parts
    if any(origin):
        me.transform(Matrix.Translation(-Vector(origin)))
        ob.location = Vector(origin)
    return ob

def join(objs, name):
    if len(objs) == 1:
        objs[0].name = name; objs[0].data.name = name; return objs[0]
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active; o.name = name; o.data.name = name
    return o

# ---------------------------------------------------------------- model definitions
# Blender units: 1 = one tile, Z up. Each function returns a list of objects (parts).
WOOD, DARKWOOD, LEAF, LEAF2, STONE = 0x7a4e24, 0x5a3818, 0x2e7a2a, 0x3c8c30, 0x7a7470

def m_tree():
    return [join([
        part('trunk', WOOD, lambda b: jitter(bm_cone(b, 0.12, 0.09, 0.8, 6, (0, 0, 0.4)), 0.01)),
        part('leaves1', LEAF, lambda b: jitter(bm_cone(b, 0.62, 0.0, 1.1, 7, (0, 0, 1.25)), 0.03)),
        part('leaves2', LEAF2, lambda b: jitter(bm_cone(b, 0.46, 0.0, 0.85, 7, (0, 0, 1.75)), 0.03)),
    ], 'tree')]

def m_oak():
    return [join([
        part('trunk', DARKWOOD, lambda b: jitter(bm_cone(b, 0.18, 0.13, 0.95, 6, (0, 0, 0.47)), 0.01)),
        part('crown', 0x4a7a20, lambda b: jitter(bm_ico(b, 0.62, 1, (0, 0, 1.35), (1, 1, 0.8)), 0.06)),
        part('crown2', 0x5a8a28, lambda b: jitter(bm_ico(b, 0.38, 1, (0.3, 0.15, 1.65)), 0.04)),
    ], 'oak')]

def m_stump():
    return [join([part('stump', WOOD, lambda b: bm_cone(b, 0.16, 0.14, 0.22, 6, (0, 0, 0.11))),
                  part('top', 0xc8a060, lambda b: bm_cone(b, 0.135, 0.135, 0.02, 6, (0, 0, 0.225)))], 'stump')]

def rock(name, ore):
    def build(b):
        jitter(bm_ico(b, 0.42, 1, (0, 0, 0.22), (1.1, 0.95, 0.62)), 0.05)
    parts = [part('rock', STONE, build)]
    if ore is not None:
        random.seed(hash(name) & 0xffff)
        for i in range(4):
            a = i * 1.7
            parts.append(part('ore%d' % i, ore, lambda b, a=a: jitter(bm_ico(b, 0.1, 0, (math.cos(a) * 0.3, math.sin(a) * 0.26, 0.3 + (i % 2) * 0.1)), 0.02)))
    return [join(parts, name)]

def m_bush(berries=True):
    def b():
        ps = [part('bush', 0x2f6e26, lambda b: jitter(bm_ico(b, 0.38, 1, (0, 0, 0.3), (1, 1, 0.8)), 0.04))]
        if berries:
            for i in range(6):
                a = i * 1.05
                ps.append(part('berry%d' % i, 0xc02050, lambda bb, a=a: bm_ico(bb, 0.05, 0, (math.cos(a) * 0.33, math.sin(a) * 0.33, 0.32 + (i % 3) * 0.07))))
        return ps
    return [join(b(), 'bush' if berries else 'bush_empty')]

def m_fish():
    return [join([part('ring1', 0xcfefff, lambda b: bm_torus(b, 0.3, 0.025, 12, 4, (0, 0, 0.02))),
                  part('ring2', 0xa0d8ff, lambda b: bm_torus(b, 0.16, 0.02, 10, 4, (0, 0, 0.02)))], 'fish_spot')]

def m_player():
    # pivots: arms at the shoulder, legs at the hip, so the game can swing them
    return [
        part('body', 0x3a6ac0, lambda b: bm_box(b, (0.36, 0.22, 0.42), (0, 0, 0.72))),
        part('head', 0xf0c090, lambda b: (bm_box(b, (0.26, 0.26, 0.26), (0, 0, 1.08)), bm_box(b, (0.28, 0.28, 0.08), (0, 0, 1.23)))),
        part('arm_r', 0x3a6ac0, lambda b: bm_box(b, (0.1, 0.1, 0.42), (0.25, 0, 0.71)), origin=(0.25, 0, 0.92)),
        part('arm_l', 0x3a6ac0, lambda b: bm_box(b, (0.1, 0.1, 0.42), (-0.25, 0, 0.71)), origin=(-0.25, 0, 0.92)),
        part('leg_r', 0x4a3a2a, lambda b: bm_box(b, (0.13, 0.13, 0.5), (0.1, 0, 0.25)), origin=(0.1, 0, 0.5)),
        part('leg_l', 0x4a3a2a, lambda b: bm_box(b, (0.13, 0.13, 0.5), (-0.1, 0, 0.25)), origin=(-0.1, 0, 0.5)),
    ]

def m_chicken():
    return [join([part('c_body', 0xf0f0e0, lambda b: jitter(bm_ico(b, 0.18, 1, (0, 0, 0.25), (0.9, 1.2, 0.9)), 0.01)),
                  part('c_head', 0xf0f0e0, lambda b: bm_box(b, (0.13, 0.13, 0.15), (0, -0.2, 0.43))),
                  part('c_beak', 0xf0a020, lambda b: bm_cone(b, 0.04, 0, 0.09, 4, (0, -0.3, 0.42))),
                  part('c_comb', 0xd02020, lambda b: bm_box(b, (0.03, 0.08, 0.06), (0, -0.2, 0.53))),
                  part('c_legs', 0xf0a020, lambda b: (bm_box(b, (0.03, 0.03, 0.14), (0.06, 0, 0.07)), bm_box(b, (0.03, 0.03, 0.14), (-0.06, 0, 0.07))))],
                 'chicken')]

def m_mudling():
    return [join([part('m_body', 0x6a8a3a, lambda b: jitter(bm_ico(b, 0.3, 1, (0, 0, 0.35), (1, 0.85, 1.15)), 0.04)),
                  part('m_eyes', 0xffee44, lambda b: (bm_box(b, (0.08, 0.04, 0.08), (0.1, -0.25, 0.48)), bm_box(b, (0.08, 0.04, 0.08), (-0.1, -0.25, 0.48)))),
                  part('m_arms', 0x5a7a2a, lambda b: (bm_box(b, (0.08, 0.08, 0.3), (0.3, 0, 0.3)), bm_box(b, (0.08, 0.08, 0.3), (-0.3, 0, 0.3))))],
                 'mudling')]

def m_wolf():
    legs = lambda b: [bm_box(b, (0.08, 0.08, 0.32), (x, y, 0.16)) for x in (0.12, -0.12) for y in (0.28, -0.28)]
    return [join([part('w_body', 0x808088, lambda b: jitter(bm_box(b, (0.34, 0.8, 0.32), (0, 0, 0.46)), 0.01)),
                  part('w_head', 0x8a8a92, lambda b: bm_box(b, (0.28, 0.3, 0.26), (0, -0.52, 0.6))),
                  part('w_snout', 0x606068, lambda b: bm_box(b, (0.14, 0.18, 0.12), (0, -0.74, 0.55))),
                  part('w_ears', 0x606068, lambda b: (bm_cone(b, 0.05, 0, 0.12, 4, (0.09, -0.5, 0.79)), bm_cone(b, 0.05, 0, 0.12, 4, (-0.09, -0.5, 0.79)))),
                  part('w_tail', 0x707078, lambda b: bm_box(b, (0.08, 0.3, 0.08), (0, 0.5, 0.55))),
                  part('w_legs', 0x606068, legs)], 'wolf')]

def m_wall():
    return [join([part('planks', 0x9a6a3a, lambda b: [bm_box(b, (0.24, 0.16, 1.2), (-0.375 + i * 0.25, 0, 0.6)) for i in range(4)], shade=0.15),
                  part('beam', DARKWOOD, lambda b: bm_box(b, (1.0, 0.2, 0.1), (0, 0, 0.9)))], 'wall')]

def m_stone_wall():
    def build(b):
        for row in range(4):
            off = 0.125 if row % 2 else 0
            for i in range(4 if not off else 3):
                bm_box(b, (0.24, 0.3, 0.31), (-0.375 + off + i * 0.25, 0, 0.16 + row * 0.32))
    return [part('stone_wall', 0x8a8a8a, build, shade=0.18)]

def m_floor():
    return [part('floor', 0xb08050, lambda b: [bm_box(b, (0.24, 0.98, 0.06), (-0.375 + i * 0.25, 0, 0.03)) for i in range(4)], shade=0.12)]

def m_door():
    return [part('frame', DARKWOOD, lambda b: (bm_box(b, (0.08, 0.12, 1.2), (-0.48, 0, 0.6)), bm_box(b, (0.08, 0.12, 1.2), (0.48, 0, 0.6)), bm_box(b, (1.04, 0.12, 0.08), (0, 0, 1.2)))),
            part('leaf', 0x7a4a20, lambda b: (bm_box(b, (0.86, 0.07, 1.1), (0, 0, 0.56)), bm_box(b, (0.06, 0.1, 0.06), (0.3, -0.06, 0.55))), origin=(-0.43, 0, 0))]

def m_fence():
    return [join([part('rails', 0x8a5a2a, lambda b: (bm_box(b, (1.0, 0.06, 0.08), (0, 0, 0.5)), bm_box(b, (1.0, 0.06, 0.08), (0, 0, 0.25)))),
                  part('posts', 0x6a4420, lambda b: (bm_box(b, (0.1, 0.1, 0.65), (0.45, 0, 0.32)), bm_box(b, (0.1, 0.1, 0.65), (-0.45, 0, 0.32))))], 'fence')]

def m_campfire():
    def logs(b):
        for i in range(4):
            v = bm_box(b, (0.6, 0.1, 0.1), (0, 0, 0.06 + (i % 2) * 0.06))
            bmesh.ops.rotate(b, verts=v, cent=Vector((0, 0, 0)), matrix=Matrix.Rotation(i * math.pi / 4, 3, 'Z'))
    def stones(b):
        for i in range(8):
            a = i * math.pi / 4
            jitter(bm_ico(b, 0.07, 0, (math.cos(a) * 0.36, math.sin(a) * 0.36, 0.04)), 0.01)
    return [join([part('logs', 0x5a3a18, logs), part('stones', 0x7a7470, stones)], 'campfire'),
            part('flame', 0xff8030, lambda b: (bm_cone(b, 0.2, 0, 0.5, 5, (0, 0, 0.35)), bm_cone(b, 0.1, 0, 0.35, 4, (0.05, 0.03, 0.4))), origin=(0, 0, 0.12))]

def m_bed():
    return [join([part('frame', 0x8a5a2a, lambda b: bm_box(b, (0.8, 1.4, 0.3), (0, 0, 0.15))),
                  part('blanket', 0xb04040, lambda b: bm_box(b, (0.78, 1.0, 0.1), (0, 0.18, 0.35))),
                  part('pillow', 0xf0f0f0, lambda b: bm_box(b, (0.6, 0.28, 0.12), (0, -0.5, 0.36))),
                  part('head', DARKWOOD, lambda b: bm_box(b, (0.84, 0.08, 0.6), (0, -0.7, 0.3)))], 'bed')]

def m_chest():
    return [join([part('box', 0x8a5a2a, lambda b: bm_box(b, (0.7, 0.5, 0.42), (0, 0, 0.21)), shade=0.1),
                  part('lid', 0x9a6a3a, lambda b: bm_box(b, (0.72, 0.52, 0.12), (0, 0, 0.48))),
                  part('bands', 0xc0a040, lambda b: (bm_box(b, (0.08, 0.54, 0.56), (0.22, 0, 0.28)), bm_box(b, (0.08, 0.54, 0.56), (-0.22, 0, 0.28)))),
                  part('lock', 0xe0c050, lambda b: bm_box(b, (0.1, 0.06, 0.12), (0, -0.28, 0.38)))], 'chest')]

def m_furnace():
    return [join([part('body', 0x6a6a6a, lambda b: jitter(bm_cone(b, 0.45, 0.32, 1.0, 6, (0, 0, 0.5)), 0.02), shade=0.15),
                  part('chimney', 0x5a5a5a, lambda b: bm_cone(b, 0.14, 0.12, 0.4, 6, (0, 0, 1.15))),
                  part('mouth', 0xff6020, lambda b: bm_box(b, (0.32, 0.1, 0.28), (0, -0.39, 0.3)))], 'furnace')]

def m_anvil():
    return [join([part('base', 0x303034, lambda b: (bm_box(b, (0.36, 0.3, 0.12), (0, 0, 0.06)), bm_box(b, (0.2, 0.18, 0.24), (0, 0, 0.24)))),
                  part('top', 0x46464e, lambda b: (bm_box(b, (0.62, 0.28, 0.16), (0, 0, 0.44)), bm_cone(b, 0.12, 0.0, 0.22, 4, (0.38, 0, 0.45))))], 'anvil')]

def m_workbench():
    return [join([part('top', 0xa07040, lambda b: bm_box(b, (0.9, 0.6, 0.1), (0, 0, 0.6))),
                  part('legs', 0x6a4420, lambda b: [bm_box(b, (0.08, 0.08, 0.55), (x, y, 0.28)) for x in (0.38, -0.38) for y in (0.22, -0.22)]),
                  part('saw', 0xc0c0c8, lambda b: bm_box(b, (0.4, 0.12, 0.02), (0.1, 0, 0.66)))], 'workbench')]

def m_claim():
    return [join([part('pole', 0x6a4420, lambda b: bm_box(b, (0.06, 0.06, 1.6), (0, 0, 0.8))),
                  part('flag', 0xd04040, lambda b: bm_box(b, (0.5, 0.03, 0.34), (0.28, 0, 1.4)))], 'claim')]

def m_grave():
    return [join([part('stone', 0x8a8a7a, lambda b: (bm_box(b, (0.5, 0.12, 0.5), (0, 0, 0.25)), bm_cone(b, 0.25, 0.25, 0.12, 8, (0, 0, 0.5)))),
                  part('dirt', 0x5a4a30, lambda b: jitter(bm_box(b, (0.6, 0.9, 0.08), (0, 0.4, 0.04)), 0.01))], 'grave')]

def m_cursor():
    return [part('cursor', 0xffd84a, lambda b: bmesh.ops.create_icosphere(b, subdivisions=0, radius=0.18) and None)]

MODELS = {
    'tree': m_tree, 'oak': m_oak, 'stump': m_stump,
    'rock_copper': lambda: rock('rock_copper', 0xd07a40), 'rock_tin': lambda: rock('rock_tin', 0xc8c8d0),
    'rock_iron': lambda: rock('rock_iron', 0x9a5a40), 'rock_coal': lambda: rock('rock_coal', 0x1c1c1c),
    'rock_stone': lambda: rock('rock_stone', 0xa8a8a4), 'rock_empty': lambda: rock('rock_empty', None),
    'bush': lambda: m_bush(True), 'bush_empty': lambda: m_bush(False), 'fish_spot': m_fish,
    'player': m_player, 'chicken': m_chicken, 'mudling': m_mudling, 'wolf': m_wolf,
    'wall': m_wall, 'stone_wall': m_stone_wall, 'floor': m_floor, 'door': m_door, 'fence': m_fence,
    'campfire': m_campfire, 'bed': m_bed, 'chest': m_chest, 'furnace': m_furnace, 'anvil': m_anvil,
    'workbench': m_workbench, 'claim': m_claim, 'grave': m_grave, 'cursor': m_cursor,
}

# ---------------------------------------------------------------- seam check
def seam_check(ob):
    """Every connected piece must be a closed, consistently-wound shell:
    no open (boundary) edges, no edges shared by 3+ faces, no duplicate vertices,
    no zero-area faces, no loose vertices/edges, and normals pointing outward."""
    bm = bmesh.new(); bm.from_mesh(ob.data)
    res = {}
    res['verts'] = len(bm.verts); res['tris'] = sum(len(f.verts) - 2 for f in bm.faces)
    res['boundary_edges'] = sum(1 for e in bm.edges if len(e.link_faces) == 1)
    res['nonmanifold_edges'] = sum(1 for e in bm.edges if len(e.link_faces) > 2)
    res['wire_edges'] = sum(1 for e in bm.edges if len(e.link_faces) == 0)
    res['loose_verts'] = sum(1 for v in bm.verts if not v.link_edges)
    res['zero_area_faces'] = sum(1 for f in bm.faces if f.calc_area() < 1e-8)
    # duplicate verts (would show as cracks once lit)
    before = len(bm.verts)
    bm2 = bm.copy(); bmesh.ops.remove_doubles(bm2, verts=bm2.verts, dist=1e-5); res['duplicate_verts'] = before - len(bm2.verts); bm2.free()
    # winding: edges whose two faces disagree on direction
    bad = 0
    for e in bm.edges:
        if len(e.link_faces) == 2:
            f1, f2 = e.link_faces
            l1 = [l for l in f1.loops if l.edge == e][0]; l2 = [l for l in f2.loops if l.edge == e][0]
            if l1.vert == l2.vert: bad += 1
    res['flipped_edges'] = bad
    # outward normals: signed volume of each shell should be positive
    vol = 0.0
    for f in bm.faces:
        vs = [v.co for v in f.verts]
        for i in range(1, len(vs) - 1): vol += vs[0].dot(vs[i].cross(vs[i + 1])) / 6
    res['volume'] = round(vol, 5)
    res['ok'] = all(res[k] == 0 for k in ('boundary_edges', 'nonmanifold_edges', 'wire_edges', 'loose_verts', 'zero_area_faces', 'duplicate_verts', 'flipped_edges')) and vol > 0
    bm.free(); return res

# ---------------------------------------------------------------- export helpers
def export_glb(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, name + '.glb'), export_format='GLB', use_selection=True,
                              export_yup=True, export_apply=True, export_vertex_color='ACTIVE', export_normals=True,
                              export_texcoords=False, export_materials='EXPORT')

def wii_parts(objs):
    """Triangles in Y-up game space, colour per vertex, one entry per (animatable) part."""
    parts = []
    for o in objs:
        me = o.data; me.calc_loop_triangles()
        col = me.color_attributes.active_color
        tris = []
        for t in me.loop_triangles:
            for li in t.loops:
                v = me.vertices[me.loops[li].vertex_index].co
                c = col.data[li].color
                tris.append((round(v.x, 4), round(v.z, 4), round(-v.y, 4), int(c[0] * 255), int(c[1] * 255), int(c[2] * 255)))
        loc = o.location
        parts.append((o.name, (round(loc.x, 4), round(loc.z, 4), round(-loc.y, 4)), tris))
    return parts

# ---------------------------------------------------------------- build everything
report, wii = {}, {}
layout = []
for idx, (name, fn) in enumerate(MODELS.items()):
    reset()
    objs = fn()
    report[name] = {o.name: seam_check(o) for o in objs}
    export_glb(objs, name)
    wii[name] = wii_parts(objs)

json.dump(sorted(MODELS.keys()), open(os.path.join(OUT, 'manifest.json'), 'w'))
json.dump(report, open(os.path.join(ROOT, 'assets', 'seam_report.json'), 'w'), indent=1)

# Wii header
with open(os.path.join(ROOT, 'wii', 'source', 'models_data.h'), 'w') as f:
    f.write('// Generated by blender/make_assets.py - do not edit.\n#pragma once\n#include "models.h"\n\n')
    for name, parts in wii.items():
        for pi, (pname, loc, tris) in enumerate(parts):
            f.write('static const WWVert %s_%d[] = {\n' % (name, pi))
            for (x, y, z, r, g, b) in tris: f.write('{%.4ff,%.4ff,%.4ff,%d,%d,%d},' % (x, y, z, r, g, b))
            f.write('\n};\n')
        f.write('static const WWPart %s_parts[] = {\n' % name)
        for pi, (pname, loc, tris) in enumerate(parts):
            f.write('  {"%s", {%.4ff,%.4ff,%.4ff}, %d, %s_%d},\n' % (pname, loc[0], loc[1], loc[2], len(tris), name, pi))
        f.write('};\n')
    f.write('\nconst WWModel ww_models[] = {\n')
    for name, parts in wii.items(): f.write('  {"%s", %d, %s_parts},\n' % (name, len(parts), name))
    f.write('};\nconst int ww_model_count = %d;\n' % len(wii))

# ---------------------------------------------------------------- contact sheets for a visual check
def contact_sheet(path, cam_rot, cam_dist_z):
    reset()
    sc = bpy.context.scene
    names = list(MODELS.keys()); cols = 6
    for i, name in enumerate(names):
        bpy.ops.import_scene.gltf(filepath=os.path.join(OUT, name + '.glb'))
        x, y = (i % cols) * 2.4, -(i // cols) * 3.6
        for o in bpy.context.selected_objects:
            if o.parent is None: o.location += Vector((x, y, 0))
    sc.render.engine = 'BLENDER_WORKBENCH'
    sh = sc.display.shading
    sh.light = 'STUDIO'; sh.color_type = 'VERTEX'; sh.show_cavity = False; sh.show_object_outline = False
    sh.background_type = 'VIEWPORT'; sh.background_color = (0.08, 0.05, 0.14)
    sc.render.resolution_x, sc.render.resolution_y = 1600, 1200
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
    cam.data.type = 'ORTHO'; cam.data.ortho_scale = 17
    cx, cy = (cols - 1) * 2.4 / 2, -((len(names) - 1) // cols) * 3.6 / 2
    cam.rotation_euler = cam_rot
    d = Matrix.Rotation(cam_rot[2], 4, 'Z') @ Matrix.Rotation(cam_rot[0], 4, 'X') @ Vector((0, 0, 30, 1))
    cam.location = Vector((cx + d.x, cy + d.y, d.z + cam_dist_z))
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)

contact_sheet(os.path.join(REN, 'contact_front.png'), (math.radians(62), 0, math.radians(0)), 0.6)
contact_sheet(os.path.join(REN, 'contact_back_low.png'), (math.radians(100), 0, math.radians(200)), -0.5)

# app icon: a little diorama
def icon(size, path):
    reset()
    sc = bpy.context.scene
    for name, loc in (('tree', (-0.5, 0.4, 0)), ('player', (0.25, -0.1, 0)), ('rock_copper', (0.75, 0.5, 0)), ('campfire', (-0.2, -0.55, 0))):
        bpy.ops.import_scene.gltf(filepath=os.path.join(OUT, name + '.glb'))
        for o in bpy.context.selected_objects:
            if o.parent is None: o.location += Vector(loc)
    part('ground', 0x5c9a3a, lambda b: bm_cone(b, 1.35, 1.35, 0.2, 10, (0, 0, -0.1)))
    sc.render.engine = 'BLENDER_WORKBENCH'
    sh = sc.display.shading; sh.light = 'STUDIO'; sh.color_type = 'VERTEX'; sh.background_type = 'VIEWPORT'; sh.background_color = (0.16, 0.1, 0.29)
    sc.render.resolution_x = sc.render.resolution_y = size
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
    cam.data.type = 'ORTHO'; cam.data.ortho_scale = 3.3
    cam.rotation_euler = (math.radians(58), 0, math.radians(35)); cam.location = (6 * math.sin(math.radians(35)), -6 * math.cos(math.radians(35)), 4.0 + 0.6)
    sc.render.filepath = path; bpy.ops.render.render(write_still=True)

icon(512, os.path.join(ROOT, 'client', 'icon-512.png'))
icon(192, os.path.join(ROOT, 'client', 'icon-192.png'))
icon(256, os.path.join(ROOT, 'wii', 'icon.png'))

bad = {n: {p: r for p, r in parts.items() if not r['ok']} for n, parts in report.items()}
bad = {n: p for n, p in bad.items() if p}
print('SEAMCHECK', 'ALL OK' if not bad else json.dumps(bad))
