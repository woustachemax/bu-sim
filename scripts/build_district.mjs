// Build streamable, terrain-fitted tiles from ~/scratch/bu-models/bu_district.glb
//
//   node scripts/build_district.mjs [path/to/bu_district.glb]
//
// Inputs : static/data/terrain.json + terrain.bin   (USGS 3DEP bare-earth DTM, 2 m, metres above Marsh Plaza grade)
//          scripts/terrain_fixes.json               (cuts/fills written by check_doors.mjs --fix; optional)
//          scripts/roof_fixes.json                  (vertical remaps written by check_roofs.mjs --fix; optional)
// Outputs: static/tiles/manifest.json, static/tiles/t_<ix>_<iz>.glb, static/tiles/far.glb
//          static/data/terrain4.json + terrain4.bin  (the 4 m graded terrain everything was fitted to)
//          raw/district_index.json                   (per-building / per-door metadata for the checks)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { NodeIO, Document } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshGPUInstancing } from '@gltf-transform/extensions'
import { quantize, reorder, meshopt } from '@gltf-transform/functions'
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer'
import { Terrain, gradeTerrain, polyDistance } from './lib/terrain.mjs'
import { SurfaceIndex } from './lib/surface.mjs'
import { buildKerbs, buildMarkings, buildSkirts } from './lib/streetscape.mjs'
import { buildFacades } from './lib/facades.mjs'

const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const SRC = process.argv[2] || path.join(os.homedir(), 'scratch/bu-models/bu_district.glb')
const OUT = path.join(ROOT, 'static/tiles')
const TILE = 250
const GROUND_TOL = 0.1   // max deviation of draped ground from the terrain surface (m)
const DOOR_MATERIALS = /door/i

await MeshoptEncoder.ready
await MeshoptDecoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder })

const t0 = Date.now()
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a)
const src = await io.read(SRC)
log('read', SRC)

class BuildingGrid {
    // rasterised building bounding boxes -> id, for windows that do not share vertices with walls
    constructor(buildings, res) {
        this.res = res
        this.map = new Map()
        buildings.list.forEach((b, i) => {
            for (let x = Math.floor((b.minX - 0.6) / res); x <= Math.floor((b.maxX + 0.6) / res); x++)
                for (let z = Math.floor((b.minZ - 0.6) / res); z <= Math.floor((b.maxZ + 0.6) / res); z++) {
                    const k = x * 100000 + z
                    const prev = this.map.get(k)
                    // prefer the smaller building when boxes overlap
                    const area = (b.maxX - b.minX) * (b.maxZ - b.minZ)
                    if (prev === undefined || prev.area > area) this.map.set(k, { id: i, area })
                }
        })
    }
    lookup(x, z) { const e = this.map.get(Math.floor(x / this.res) * 100000 + Math.floor(z / this.res)); return e ? e.id : -1 }
}

// ------------------------------------------------------------------------------------------------ collect geometry
const mat4Apply = (m, x, y, z) => [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
]
function normalMatrix(m) {
    // inverse-transpose of the upper 3x3 (handles negative / non-uniform scale)
    const a = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]
    const [a00, a01, a02, a10, a11, a12, a20, a21, a22] = a
    const b01 = a22 * a11 - a12 * a21, b11 = -a22 * a10 + a12 * a20, b21 = a21 * a10 - a11 * a20
    const det = a00 * b01 + a01 * b11 + a02 * b21
    const inv = [b01, -a22 * a01 + a02 * a21, a12 * a01 - a02 * a11,
        b11, a22 * a00 - a02 * a20, -a12 * a00 + a02 * a10,
        b21, -a21 * a00 + a01 * a20, a11 * a00 - a01 * a10].map(v => v / det)
    return { n: [inv[0], inv[3], inv[6], inv[1], inv[4], inv[7], inv[2], inv[5], inv[8]], det }
}

function classify(name, parentName) {
    if (parentName?.startsWith('at_')) return { kind: 'hero', hero: parentName.slice(3) }
    if (/^tree/.test(name)) return { kind: 'tree' }
    if (/^label/.test(name)) return { kind: 'drop' }
    if (/^water/.test(name)) return { kind: 'water' }
    if (/^(bridge|railbridge)_/.test(name)) return { kind: 'bridge', group: name.split('_')[0] }
    if (/^ground_/.test(name)) return { kind: 'drop' } // replaced by the lidar terrain
    if (/^(roads|parks|rail|beach_sand|stops_walk)/.test(name)) return { kind: 'ground' }
    if (/^(buildings|windows|dominos)_/.test(name)) return { kind: 'osmb' }
    return { kind: 'object' } // shelters, benches, etc.
}

const parts = []      // { kind, hero?, name, material, pos: Float32Array (world), nor, uv, idx: Uint32Array }
const trees = []      // { mesh, matrix }
const heroes = {}     // key -> { origin:[x,z], facing:[x,z], matrix }
for (const node of src.getRoot().listNodes()) {
    const parent = node.getParentNode()
    if (node.getName().startsWith('at_')) {
        const m = node.getWorldMatrix()
        heroes[node.getName().slice(3)] = { origin: [m[12], m[14]], facing: norm2([m[8], m[10]]), det: normalMatrix(m).det }
    }
    const mesh = node.getMesh()
    if (!mesh) continue
    const c = classify(node.getName(), parent?.getName())
    if (c.kind === 'drop') continue
    const m = node.getWorldMatrix()
    if (c.kind === 'tree') { trees.push({ mesh, matrix: m }); continue }
    const { n: nm, det } = normalMatrix(m)
    for (const prim of mesh.listPrimitives()) {
        const P = prim.getAttribute('POSITION').getArray()
        const N = prim.getAttribute('NORMAL')?.getArray()
        const UV = prim.getAttribute('TEXCOORD_0')?.getArray()
        const count = P.length / 3
        const pos = new Float32Array(P.length), nor = new Float32Array(P.length)
        for (let i = 0; i < count; i++) {
            const w = mat4Apply(m, P[i * 3], P[i * 3 + 1], P[i * 3 + 2])
            pos.set(w, i * 3)
            if (N) {
                const x = N[i * 3], y = N[i * 3 + 1], z = N[i * 3 + 2]
                let nx = nm[0] * x + nm[3] * y + nm[6] * z, ny = nm[1] * x + nm[4] * y + nm[7] * z, nz = nm[2] * x + nm[5] * y + nm[8] * z
                const l = Math.hypot(nx, ny, nz) || 1
                nor.set([nx / l, ny / l, nz / l], i * 3)
            }
        }
        let idx = prim.getIndices() ? Uint32Array.from(prim.getIndices().getArray()) : Uint32Array.from({ length: count }, (_, i) => i)
        if (det < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]] // mirrored: fix winding
        parts.push({ ...c, name: node.getName(), material: prim.getMaterial(), pos, nor: N ? nor : null, uv: UV ? Float32Array.from(UV) : null, idx, mirrored: det < 0 })
    }
}
// registration to lidar/OSM (measured by scripts/register_district.mjs)
const shift = readJSON(path.join(ROOT, 'scripts/district_shift.json'), { dx: 0, dz: 0 })
if (shift.dx || shift.dz) {
    for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) { p.pos[i] += shift.dx; p.pos[i + 2] += shift.dz }
    for (const t of trees) { t.matrix[12] += shift.dx; t.matrix[14] += shift.dz }
    for (const h of Object.values(heroes)) { h.origin[0] += shift.dx; h.origin[1] += shift.dz }
}
log(`parts ${parts.length}, trees ${trees.length}, heroes ${Object.keys(heroes).length}, registration shift (${shift.dx}, ${shift.dz}) m`)

const srcMats = new Map(src.getRoot().listMaterials().map(m => [m.getName(), m]))
const newMat = (name, rgb, rough = 0.8, metal = 0) => src.createMaterial(name).setBaseColorFactor([...rgb, 1]).setRoughnessFactor(rough).setMetallicFactor(metal)
const M = {
    kerb: newMat('b2_kerb', [0.36, 0.36, 0.35], 0.75),
    white: newMat('b2_paint_white', [0.86, 0.86, 0.82], 0.55),
    yellow: newMat('b2_paint_yellow', [0.92, 0.66, 0.08], 0.55),
    manhole: newMat('b2_manhole', [0.2, 0.19, 0.18], 0.45, 0.7),
    drain: newMat('b2_drain', [0.16, 0.16, 0.16], 0.5, 0.7),
    post: newMat('b2_post', [0.93, 0.93, 0.93], 0.4),
}
let swapped = 0
for (const p of parts) {
    if (p.kind === 'hero' && p.hero === 'law_tower' && /^b2_(red|yellow)$/.test(p.material.getName())) { p.material = srcMats.get('b2_glass'); swapped++ }
}
let windowCount = 0
for (const p of parts) if (p.kind === 'osmb' && /^windows/.test(p.name)) windowCount += windowUVs(p)
log(`law tower panels set to glass: ${swapped / 1} parts; window quads with frame UVs: ${windowCount}`)

// ------------------------------------------------------------------------------------------------ terrain + grading
const raw = Terrain.load(path.join(ROOT, 'static/data/terrain'))
// hero pads: entrance height, flatten under each footprint and blend out
const roofFixes = readJSON(path.join(ROOT, 'scripts/roof_fixes.json'), {})
const pads = []
for (const [key, h] of Object.entries(heroes)) {
    const heroParts = parts.filter(p => p.kind === 'hero' && p.hero === key)
    const foot = []
    for (const p of heroParts) for (let i = 0; i < p.pos.length; i += 3) if (p.pos[i + 1] < 0.6) foot.push([p.pos[i], p.pos[i + 2]])
    const entrance = key === 'fenway' ? h.origin : [h.origin[0] + h.facing[0] * 1.5, h.origin[1] + h.facing[1] * 1.5]
    h.base = raw.sample(...entrance)
    h.entrance = entrance
    h.hull = convexHull(foot)
    pads.push({ key, hull: h.hull, level: h.base })
}
const fixes = readJSON(path.join(ROOT, 'scripts/terrain_fixes.json'), [])
const waterParts0 = parts.filter(p => p.kind === 'water')
const waterTris = []
for (const p of waterParts0) for (let t = 0; t < p.idx.length; t += 3) {
    const a = p.idx[t] * 3, b = p.idx[t + 1] * 3, c = p.idx[t + 2] * 3
    waterTris.push([p.pos[a], p.pos[a + 2], p.pos[b], p.pos[b + 2], p.pos[c], p.pos[c + 2]])
}
const rawWaterY = waterLevel(waterParts0, raw)
const terrain = gradeTerrain(raw, { pads, fixes, water: { tris: waterTris, level: rawWaterY }, res: 4, falloff: 8 })
terrain.save(path.join(ROOT, 'static/data/terrain4'))
log(`terrain graded: ${pads.length} pads, ${fixes.length} door fixes -> ${terrain.nx}x${terrain.nz} @ ${terrain.res} m`)

// ------------------------------------------------------------------------------------------------ fit geometry to terrain
const heroMeta = {}
for (const [key, h] of Object.entries(heroes)) {
    const fix = roofFixes[key]
    heroMeta[key] = { origin: h.origin, facing: h.facing, base: h.base, entrance: h.entrance, yMaps: fix?.yMaps || [], mirrored: h.det < 0 }
}
const yRemap = (map, y) => {
    if (!map) return y
    // piecewise-linear [[modelY, newY], ...] through (0,0)
    const k = [[0, 0], ...map]
    for (let i = 1; i < k.length; i++) if (y <= k[i][0]) return k[i - 1][1] + (y - k[i - 1][0]) * (k[i][1] - k[i - 1][1]) / ((k[i][0] - k[i - 1][0]) || 1)
    const a = k.at(-2), b = k.at(-1)
    return b[1] + (y - b[0]) * (b[1] - a[1]) / ((b[0] - a[0]) || 1)
}

// OSM-style blocks: union walls+roofs by shared vertices -> buildings; each sits at its lowest footprint point
const osmParts = parts.filter(p => p.kind === 'osmb')
const buildings = unionBuildings(osmParts)
log(`osm blocks: ${buildings.count} buildings`)
const bgrid = new BuildingGrid(buildings, 1.0)
const inverted = orientBuildings(osmParts, buildings, bgrid)
log(`osm blocks turned outward: ${inverted} of ${buildings.count}`)
const replaced = new Set()
for (let b = 0; b < buildings.count; b++) {
    const B = buildings.list[b]
    // sample the block's footprint box on a 2 m lattice; drop it if >= 40% of it lies under a hero
    const samples = []
    for (let x = B.minX + 1; x < B.maxX; x += 2) for (let z = B.minZ + 1; z < B.maxZ; z += 2) samples.push([x, z])
    if (!samples.length) samples.push(buildings.center(b))
    for (const pad of pads) {
        if (pad.hull.length < 3) continue
        const inside = samples.filter(([x, z]) => polyDistance(x, z, pad.hull) === 0).length
        if (inside / samples.length >= 0.4) { replaced.add(b); break }
    }
}
const osmScale = new Map()
for (const f of roofFixes.osm || []) {
    let best = -1, bd = 1.5
    for (let b = 0; b < buildings.count; b++) { const [cx, cz] = buildings.center(b); const d = Math.hypot(cx - f.x, cz - f.z); if (d < bd) { bd = d; best = b } }
    if (best >= 0) osmScale.set(best, f.scale)
}
log(`osm blocks replaced by hand-built models: ${replaced.size}; lidar height rescales: ${osmScale.size}`)

for (const p of parts) {
    const P = p.pos
    if (p.kind === 'hero') {
        const hm = heroMeta[p.hero]
        for (let i = 0; i < P.length; i += 3) {
            // vertical remap happens in model space: y relative to the hero's pad
            const ly = P[i + 1] - 0.1
            P[i + 1] = hm.base + hm.yMaps.reduce((y, map) => yRemap(map, y), ly)
        }
    } else if (p.kind === 'osmb') {
        for (let i = 0; i < P.length; i += 3) {
            const b = p.bid ? p.bid[i / 3] : bgrid.lookup(P[i], P[i + 2])
            const base = b >= 0 ? buildings.base(b, terrain) : terrain.sample(P[i], P[i + 2])
            P[i + 1] = base + P[i + 1] * (osmScale.get(b) ?? 1)
        }
    } else if (p.kind === 'label') {
        for (let i = 0; i < P.length; i += 3) P[i + 1] += terrain.sample(P[i], P[i + 2])
    } else if (p.kind === 'bridge') {
        const prof = bridgeProfile(p)
        for (let i = 0; i < P.length; i += 3) P[i + 1] += prof(P[i], P[i + 2])
    }
}

const KERB_LIFT = 0.15
const facades = buildFacades({
    osmParts, replaced,
    glass: osmParts.find(p => /^windows/.test(p.name)).material,
    entry: newMat('b2_entry', [0.09, 0.066, 0.05], 0.55),
    cornice: [newMat('b2_cornice', [0.78, 0.75, 0.69], 0.8), newMat('b2_cornice2', [0.36, 0.35, 0.34], 0.8)],
    groundAt: (x, z) => terrain.sample(x, z) + GROUND_TOL + 0.03 + KERB_LIFT,
})
for (const p of facades.parts) { if (/^windows/.test(p.name)) windowUVs(p); parts.push(p) }
log('facades', JSON.stringify(facades.stats))

const KERB = 0.15
const isRoad = (p) => p.material.getName() === 'b2_road'
const RAISED = /^(b2_walk|b2_brickwalk|b2_ballast|b2_rail)$/
const liftOf = (p) => (RAISED.test(p.material.getName()) ? KERB : 0)
const roadOrig = parts.filter(p => p.kind === 'ground' && isRoad(p)).map(p => ({ pos: p.pos.slice(), idx: p.idx.slice() }))
const groundOrig = parts.filter(p => p.kind === 'ground').map(p => ({ material: p.material, pos: p.pos.slice(), idx: p.idx.slice(), lift: liftOf(p), y0: p.pos[1] }))
for (const p of parts.filter(p => p.kind === 'ground')) {
    subdivide(p, 2, terrain.bounds, terrain)
    const P = p.pos
    const lift = liftOf(p)
    for (let i = 0; i < P.length; i += 3) P[i + 1] = terrain.sample(P[i], P[i + 2]) + GROUND_TOL + 0.03 + P[i + 1] + lift
}

// water: flat at the lidar water surface
const waterParts = parts.filter(p => p.kind === 'water')
const waterY = rawWaterY
for (const p of waterParts) for (let i = 1; i < p.pos.length; i += 3) p.pos[i] = waterY + 0.05
log('water level', waterY.toFixed(2), 'm')

for (const t of trees) t.matrix[13] += terrain.sample(t.matrix[12], t.matrix[14]) + GROUND_TOL

const roadIdx = new SurfaceIndex(4), sideIdx = new SurfaceIndex(4)
for (const p of parts) {
    if ((p.kind === 'ground' || p.kind === 'bridge') && isRoad(p)) roadIdx.addPart(p.pos, p.idx)
    else if (p.kind === 'ground') sideIdx.addPart(p.pos, p.idx)
}
const surfaceAt = (x, z) => {
    const near = terrain.sample(x, z) + 0.3
    const a = roadIdx.locate(x, z, near), b = sideIdx.locate(x, z, near)
    const c = [a, b].filter(v => v !== null && Math.abs(v - near) < 0.8)
    return c.length ? Math.max(...c) : terrain.sample(x, z) + GROUND_TOL + 0.03 + 0.09
}
for (const p of parts) if (p.kind === 'object') rigidComponents(p, { sample: surfaceAt })
const kerbs = buildKerbs(roadOrig, roadIdx, sideIdx, terrain, { height: KERB })
const matIdx = new Map()
for (const p of parts) if (p.kind === 'ground') { if (!matIdx.has(p.material)) matIdx.set(p.material, new SurfaceIndex(4)); matIdx.get(p.material).addPart(p.pos, p.idx) }
for (const g of groundOrig) g.expect = (x, z) => terrain.sample(x, z) + GROUND_TOL + 0.03 + g.y0 + g.lift
let skirtTris = 0
const allIdx = new SurfaceIndex(4)
for (const p of parts) if (p.kind === 'ground') allIdx.addPart(p.pos, p.idx)
const outside = (x, z, y) => { const o = allIdx.locate(x, z, y); return o === null ? terrain.sample(x, z) : o }
for (const [mat, mesh] of buildSkirts(groundOrig, (m) => matIdx.get(m), outside)) { parts.push(mesh.toPart('skirt', 'skirt', mat)); skirtTris += mesh.count }
log(`ground skirts ${skirtTris} tris`)
parts.push(kerbs.toPart('kerb', 'kerbs', M.kerb))
parts.push(kerbs.verge.toPart('skirt', 'verge', srcMats.get('b2_park')))
const osm = JSON.parse(fs.readFileSync(path.join(ROOT, 'raw/osm.json'), 'utf8'))
const mk = buildMarkings(osm, roadIdx, { terrain })
parts.push(mk.white.toPart('markings', 'paint_white', M.white), mk.yellow.toPart('markings', 'paint_yellow', M.yellow),
    mk.manholes.toPart('markings', 'manholes', M.manhole), mk.drains.toPart('markings', 'drains', M.drain), mk.posts.toPart('props', 'flex_posts', M.post))
log(`kerbs ${kerbs.count} tris, verge ${kerbs.verge.count}; markings ${JSON.stringify(mk.stats)}`)

// ------------------------------------------------------------------------------------------------ tiles
const tileOf = (x, z) => (terrain.inside(x, z) ? `${Math.floor(x / TILE)}_${Math.floor(z / TILE)}` : 'far')
const tiles = new Map()
const getTile = (k) => {
    if (!tiles.has(k)) tiles.set(k, { key: k, groups: new Map(), trees: [], bounds: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], heroes: new Set() })
    return tiles.get(k)
}
const heroTile = {}
for (const [key, h] of Object.entries(heroMeta)) heroTile[key] = tileOf(...h.origin)
const buildingTile = new Map()

for (const p of parts) {
    const P = p.pos, I = p.idx
    for (let t = 0; t < I.length; t += 3) {
        const a = I[t], b = I[t + 1], c = I[t + 2]
        let key
        if (p.kind === 'osmb' && replaced.size) {
            const bid = p.bid ? p.bid[a] : bgrid.lookup((P[a * 3] + P[b * 3] + P[c * 3]) / 3, (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3)
            if (replaced.has(bid)) continue
        }
        if (p.kind === 'hero') key = heroTile[p.hero]
        else if (p.kind === 'osmb' && p.bid && p.bid[a] >= 0) {
            const bid = p.bid[a]
            if (!buildingTile.has(bid)) { const [cx, cz] = buildings.center(bid); buildingTile.set(bid, tileOf(cx, cz)) }
            key = buildingTile.get(bid)
        } else {
            const cx = (P[a * 3] + P[b * 3] + P[c * 3]) / 3, cz = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3
            key = tileOf(cx, cz)
        }
        const tile = getTile(key)
        if (p.kind === 'hero') tile.heroes.add(p.hero)
        const gk = p.material.getName() + (p.kind === 'hero' ? `|hero:${p.hero}` : `|${p.kind}`) + (p.uv ? '|uv' : '') + (p.uv2 ? '|uv2' : '')
        if (!tile.groups.has(gk)) tile.groups.set(gk, { material: p.material, hasUV: !!p.uv, hasUV2: !!p.uv2, hasN: !!p.nor, pos: [], nor: [], uv: [], uv2: [], hero: p.kind === 'hero' ? p.hero : null, door: DOOR_MATERIALS.test(p.material.getName()), kind: p.kind })
        const g = tile.groups.get(gk)
        for (const v of [a, b, c]) {
            const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2]
            g.pos.push(x, y, z)
            if (g.hasN) g.nor.push(p.nor ? p.nor[v * 3] : 0, p.nor ? p.nor[v * 3 + 1] : 1, p.nor ? p.nor[v * 3 + 2] : 0)
            if (g.hasUV) g.uv.push(p.uv ? p.uv[v * 2] : 0, p.uv ? p.uv[v * 2 + 1] : 0)
            if (g.hasUV2) g.uv2.push(p.uv2 ? p.uv2[v * 2] : 1, p.uv2 ? p.uv2[v * 2 + 1] : 1)
            const bb = tile.bounds
            if (x < bb[0]) bb[0] = x; if (y < bb[1]) bb[1] = y; if (z < bb[2]) bb[2] = z
            if (x > bb[3]) bb[3] = x; if (y > bb[4]) bb[4] = y; if (z > bb[5]) bb[5] = z
        }
    }
}
for (const t of trees) getTile(tileOf(t.matrix[12], t.matrix[14])).trees.push(t)

const terrainLift = liftMap(terrain, roadIdx, pads, GROUND_TOL + 0.03 + 0.09, 1.5)
for (const tile of tiles.values()) {
    if (tile.key === 'far') continue
    const [ix, iz] = tile.key.split('_').map(Number)
    tile.terrain = terrain.meshFor(ix * TILE, iz * TILE, (ix + 1) * TILE, (iz + 1) * TILE, 0, terrainLift)
}
// a coarse terrain skirt for the far tile so the horizon is not a hole
getTile('far').terrain = terrain.coarseMesh(16)

fs.rmSync(OUT, { recursive: true, force: true })
fs.mkdirSync(OUT, { recursive: true })
const matCache = new Map()
const manifest = { tileSize: TILE, attribution: '© OpenStreetMap contributors', terrain: 'USGS 3DEP (public domain)', waterY, tiles: [] }
let totalTris = 0, totalBytes = 0
for (const tile of tiles.values()) {
    const doc = new Document()
    const buffer = doc.createBuffer()
    const inst = doc.createExtension(EXTMeshGPUInstancing).setRequired(true)
    const scene = doc.createScene()
    const root = doc.createNode(tile.key)
    scene.addChild(root)
    const mats = new Map()
    const cloneMat = (m) => {
        if (mats.has(m)) return mats.get(m)
        const c = copyMaterial(doc, m)
        mats.set(m, c)
        return c
    }
    let tris = 0
    const heroNodes = new Map()
    for (const g of tile.groups.values()) {
        const prim = doc.createPrimitive()
            .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(g.pos)).setBuffer(buffer))
            .setMaterial(cloneMat(g.material))
        if (g.hasN) prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(g.nor)).setBuffer(buffer))
        if (g.hasUV) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(g.uv)).setBuffer(buffer))
        if (g.hasUV2) prim.setAttribute('TEXCOORD_1', doc.createAccessor().setType('VEC2').setArray(new Float32Array(g.uv2)).setBuffer(buffer))
        tris += g.pos.length / 9
        const meshName = g.hero ? `hero:${g.hero}` : g.kind
        let node = g.hero ? heroNodes.get(g.hero) : null
        if (!node) {
            node = doc.createNode(meshName).setMesh(doc.createMesh(meshName))
            node.setExtras({ kind: g.kind, hero: g.hero || undefined })
            root.addChild(node)
            if (g.hero) heroNodes.set(g.hero, node)
        }
        node.getMesh().addPrimitive(prim)
        if (g.door) prim.setExtras({ door: true })
    }
    if (tile.terrain) {
        const tm = doc.createMaterial('terrain').setBaseColorFactor([0.42, 0.44, 0.36, 1]).setRoughnessFactor(1).setMetallicFactor(0)
        const prim = doc.createPrimitive()
            .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(tile.terrain.pos).setBuffer(buffer))
            .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(tile.terrain.nor).setBuffer(buffer))
            .setIndices(doc.createAccessor().setType('SCALAR').setArray(tile.terrain.idx).setBuffer(buffer))
            .setMaterial(tm)
        const n = doc.createNode('terrain').setMesh(doc.createMesh('terrain').addPrimitive(prim))
        n.setExtras({ kind: 'terrain' })
        root.addChild(n)
        tris += tile.terrain.idx.length / 3
    }
    // trees as GPU instances, one node per tree species
    const bySpecies = new Map()
    for (const t of tile.trees) { if (!bySpecies.has(t.mesh)) bySpecies.set(t.mesh, []); bySpecies.get(t.mesh).push(t.matrix) }
    let instances = 0
    for (const [srcMesh, mats4] of bySpecies) {
        const mesh = doc.createMesh(srcMesh.getName())
        for (const sp of srcMesh.listPrimitives()) {
            const np = doc.createPrimitive().setMaterial(cloneMat(sp.getMaterial()))
            for (const sem of ['POSITION', 'NORMAL', 'TEXCOORD_0']) {
                const a = sp.getAttribute(sem)
                if (a) np.setAttribute(sem, doc.createAccessor().setType(a.getType()).setArray(a.getArray().slice()).setBuffer(buffer))
            }
            if (sp.getIndices()) np.setIndices(doc.createAccessor().setType('SCALAR').setArray(sp.getIndices().getArray().slice()).setBuffer(buffer))
            mesh.addPrimitive(np)
        }
        const T = new Float32Array(mats4.length * 3), R = new Float32Array(mats4.length * 4), S = new Float32Array(mats4.length * 3)
        mats4.forEach((m, i) => { const { t, r, s } = decompose(m); T.set(t, i * 3); R.set(r, i * 4); S.set(s, i * 3) })
        const batch = inst.createInstancedMesh()
            .setAttribute('TRANSLATION', doc.createAccessor().setType('VEC3').setArray(T).setBuffer(buffer))
            .setAttribute('ROTATION', doc.createAccessor().setType('VEC4').setArray(R).setBuffer(buffer))
            .setAttribute('SCALE', doc.createAccessor().setType('VEC3').setArray(S).setBuffer(buffer))
        const n = doc.createNode(srcMesh.getName()).setMesh(mesh).setExtension('EXT_mesh_gpu_instancing', batch)
        n.setExtras({ kind: 'trees' })
        root.addChild(n)
        instances += mats4.length
    }
    if (!tile.groups.size && !tile.terrain && !instances) continue
    await doc.transform(reorder({ encoder: MeshoptEncoder }), quantize({ quantizePosition: 16, quantizeNormal: 10, quantizeTexcoord: 12 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }))
    const file = `t_${tile.key}.glb`
    const bytes = await io.writeBinary(doc)
    fs.writeFileSync(path.join(OUT, file), bytes)
    totalTris += tris; totalBytes += bytes.length
    const b = tile.bounds
    const [ix, iz] = tile.key === 'far' ? [null, null] : tile.key.split('_').map(Number)
    manifest.tiles.push({
        key: tile.key, file, bytes: bytes.length, tris: Math.round(tris), instances, heroes: [...tile.heroes],
        bounds: tile.key === 'far' ? b : [ix * TILE, Math.min(b[1], terrain.min), iz * TILE, (ix + 1) * TILE, Math.max(b[4], terrain.max), (iz + 1) * TILE],
        always: tile.key === 'far',
    })
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1))
fs.writeFileSync(path.join(ROOT, 'raw/district_index.json'), JSON.stringify({ heroes: heroMeta, heroTile, waterY, terrain: 'static/data/terrain4' }, null, 1))
log(`tiles ${manifest.tiles.length}, ${Math.round(totalTris).toLocaleString('en-US')} tris, ${(totalBytes / 1e6).toFixed(1)} MB (source ${(fs.statSync(SRC).size / 1e6).toFixed(1)} MB)`)

// ================================================================================================ helpers
function bridgeProfile(p) {
    bridgeProfile.cache = bridgeProfile.cache || new Map()
    if (!bridgeProfile.cache.has(p.group)) {
        const ref = parts.find(q => q.kind === 'bridge' && q.group === p.group && q.material.getName() === (p.group === 'bridge' ? 'b2_road' : 'b2_rail')) || p
        const ends = bridgeEnds(ref.pos)
        const ya = terrain.sample(...ends.a), yb = terrain.sample(...ends.b)
        const deck = p.group === 'bridge' ? 6.4 - (GROUND_TOL + 0.03 + 0.13) : 0
        const N = 200, raw = new Float32Array(N + 1)
        for (let k = 0; k <= N; k++) {
            const t = k / N
            const x = ends.a[0] + (ends.b[0] - ends.a[0]) * t, z = ends.a[1] + (ends.b[1] - ends.a[1]) * t
            raw[k] = p.group === 'bridge' ? Math.max(ya + (yb - ya) * t, terrain.sample(x, z)) : ya + (yb - ya) * t
        }
        const sm = new Float32Array(N + 1)
        for (let k = 0; k <= N; k++) { let m = -Infinity; for (let j = Math.max(0, k - 6); j <= Math.min(N, k + 6); j++) m = Math.max(m, raw[j]); sm[k] = m }
        const out = new Float32Array(N + 1)
        for (let k = 0; k <= N; k++) { let a = 0, c = 0; for (let j = Math.max(0, k - 6); j <= Math.min(N, k + 6); j++) { a += sm[j]; c++ } out[k] = a / c }
        out[0] = raw[0]; out[N] = raw[N]
        bridgeProfile.cache.set(p.group, (x, z) => {
            const t = Math.max(0, Math.min(1, ends.t(x, z))) * N
            const k = Math.floor(t), f = t - k
            return out[k] + (out[Math.min(N, k + 1)] - out[k]) * f - deck
        })
    }
    return bridgeProfile.cache.get(p.group)
}

function liftMap(terr, roadIdx, pads, amount, clear) {
    const { nx, nz, res, x0, z0 } = terr
    const lift = new Float32Array(nx * nz).fill(amount)
    const zero = (i, k) => { if (i >= 0 && k >= 0 && i < nx && k < nz) lift[k * nx + i] = 0 }
    const segDist = (px, pz, ax, az, bx, bz) => {
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2))
        return Math.hypot(px - ax - dx * t, pz - az - dz * t)
    }
    for (const t of roadIdx.tris) {
        const xs = [t[0], t[3], t[6]], zs = [t[2], t[5], t[8]]
        const i0 = Math.floor((Math.min(...xs) - clear - x0) / res), i1 = Math.ceil((Math.max(...xs) + clear - x0) / res)
        const k0 = Math.floor((Math.min(...zs) - clear - z0) / res), k1 = Math.ceil((Math.max(...zs) + clear - z0) / res)
        for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
            const px = x0 + i * res, pz = z0 + k * res
            const d = (t[5] - t[8]) * (t[0] - t[6]) + (t[6] - t[3]) * (t[2] - t[8])
            const u = ((t[5] - t[8]) * (px - t[6]) + (t[6] - t[3]) * (pz - t[8])) / d
            const v = ((t[8] - t[2]) * (px - t[6]) + (t[0] - t[6]) * (pz - t[8])) / d
            const inside = u >= 0 && v >= 0 && u + v <= 1
            if (inside || Math.min(segDist(px, pz, t[0], t[2], t[3], t[5]), segDist(px, pz, t[3], t[5], t[6], t[8]), segDist(px, pz, t[6], t[8], t[0], t[2])) <= clear) zero(i, k)
        }
    }
    for (const pad of pads) {
        if (pad.hull.length < 3) continue
        const xs = pad.hull.map(p => p[0]), zs = pad.hull.map(p => p[1])
        for (let k = Math.floor((Math.min(...zs) - 3 - z0) / res); k <= Math.ceil((Math.max(...zs) + 3 - z0) / res); k++)
            for (let i = Math.floor((Math.min(...xs) - 3 - x0) / res); i <= Math.ceil((Math.max(...xs) + 3 - x0) / res); i++)
                if (polyDistance(x0 + i * res, z0 + k * res, pad.hull) <= 2.5) zero(i, k)
    }
    return lift
}

function windowUVs(p) {
    const n = p.pos.length / 3
    const parent = Int32Array.from({ length: n }, (_, i) => i)
    const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a] } return a }
    for (let t = 0; t < p.idx.length; t += 3) { const a = find(p.idx[t]); parent[find(p.idx[t + 1])] = a; parent[find(p.idx[t + 2])] = a }
    const comps = new Map()
    for (let i = 0; i < n; i++) { const r = find(i); if (!comps.has(r)) comps.set(r, []); comps.get(r).push(i) }
    const faceN = new Map()
    for (let t = 0; t < p.idx.length; t += 3) {
        const r = find(p.idx[t])
        if (faceN.has(r)) continue
        const a = p.idx[t] * 3, b = p.idx[t + 1] * 3, c = p.idx[t + 2] * 3, P = p.pos
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]
        faceN.set(r, [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx])
    }
    p.uv = new Float32Array(n * 2)
    p.uv2 = new Float32Array(n * 2)
    for (const [r, verts] of comps) {
        const fn = faceN.get(r) || [0, 0, 1]
        let tx = -fn[2], tz = fn[0]
        const tl = Math.hypot(tx, tz)
        if (tl < 1e-6) { tx = 1; tz = 0 } else { tx /= tl; tz /= tl }
        let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
        for (const i of verts) {
            const u = p.pos[i * 3] * tx + p.pos[i * 3 + 2] * tz, v = p.pos[i * 3 + 1]
            u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v)
        }
        const w = Math.max(u1 - u0, 0.01), h = Math.max(v1 - v0, 0.01)
        for (const i of verts) {
            p.uv[i * 2] = (p.pos[i * 3] * tx + p.pos[i * 3 + 2] * tz - u0) / w
            p.uv[i * 2 + 1] = (p.pos[i * 3 + 1] - v0) / h
            p.uv2[i * 2] = w
            p.uv2[i * 2 + 1] = h
        }
    }
    return comps.size
}

function readJSON(p, fallback) { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return fallback } }
function norm2([x, z]) { const l = Math.hypot(x, z) || 1; return [x / l, z / l] }

function copyMaterial(doc, m) {
    const c = doc.createMaterial(m.getName())
        .setBaseColorFactor(m.getBaseColorFactor()).setMetallicFactor(m.getMetallicFactor()).setRoughnessFactor(m.getRoughnessFactor())
        .setEmissiveFactor(m.getEmissiveFactor()).setAlphaMode(m.getAlphaMode()).setAlphaCutoff(m.getAlphaCutoff()).setDoubleSided(m.getDoubleSided())
    const tex = m.getBaseColorTexture()
    if (tex) {
        const key = tex.getName() + tex.getImage().byteLength
        let t = matCache.get(doc)?.get(key)
        if (!t) {
            const jpg = path.join(ROOT, 'raw/district_tex', tex.getName() + '.jpg')
            const useJpg = fs.existsSync(jpg) && fs.statSync(jpg).size < tex.getImage().byteLength
            t = doc.createTexture(tex.getName()).setImage(useJpg ? new Uint8Array(fs.readFileSync(jpg)) : tex.getImage().slice()).setMimeType(useJpg ? 'image/jpeg' : tex.getMimeType())
            if (!matCache.has(doc)) matCache.set(doc, new Map())
            matCache.get(doc).set(key, t)
        }
        c.setBaseColorTexture(t)
        const si = m.getBaseColorTextureInfo(), di = c.getBaseColorTextureInfo()
        di.setWrapS(si.getWrapS()).setWrapT(si.getWrapT())
    }
    return c
}

function decompose(m) {
    const sx = Math.hypot(m[0], m[1], m[2]), sy = Math.hypot(m[4], m[5], m[6]), sz = Math.hypot(m[8], m[9], m[10])
    const r = [m[0] / sx, m[1] / sx, m[2] / sx, m[4] / sy, m[5] / sy, m[6] / sy, m[8] / sz, m[9] / sz, m[10] / sz]
    const tr = r[0] + r[4] + r[8]
    let q
    if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); q = [(r[5] - r[7]) * s, (r[6] - r[2]) * s, (r[1] - r[3]) * s, 0.25 / s] }
    else if (r[0] > r[4] && r[0] > r[8]) { const s = 2 * Math.sqrt(1 + r[0] - r[4] - r[8]); q = [0.25 * s, (r[3] + r[1]) / s, (r[6] + r[2]) / s, (r[5] - r[7]) / s] }
    else if (r[4] > r[8]) { const s = 2 * Math.sqrt(1 + r[4] - r[0] - r[8]); q = [(r[3] + r[1]) / s, 0.25 * s, (r[7] + r[5]) / s, (r[6] - r[2]) / s] }
    else { const s = 2 * Math.sqrt(1 + r[8] - r[0] - r[4]); q = [(r[6] + r[2]) / s, (r[7] + r[5]) / s, 0.25 * s, (r[1] - r[3]) / s] }
    return { t: [m[12], m[13], m[14]], r: q, s: [sx, sy, sz] }
}

function convexHull(pts) {
    if (pts.length < 3) return pts
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    const lo = [], up = []
    for (const q of p) { while (lo.length >= 2 && cross(lo.at(-2), lo.at(-1), q) <= 0) lo.pop(); lo.push(q) }
    for (const q of p.reverse()) { while (up.length >= 2 && cross(up.at(-2), up.at(-1), q) <= 0) up.pop(); up.push(q) }
    return lo.slice(0, -1).concat(up.slice(0, -1))
}

function unionBuildings(osmParts) {
    // weld by position (1 cm) across all OSM-block meshes, union-find over triangles
    const keyOf = (x, y, z) => `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`
    const ids = new Map()
    const parentArr = []
    const find = (a) => { while (parentArr[a] !== a) { parentArr[a] = parentArr[parentArr[a]]; a = parentArr[a] } return a }
    const unite = (a, b) => { a = find(a); b = find(b); if (a !== b) parentArr[b] = a }
    const vid = []
    for (const p of osmParts) {
        const isWindow = /^windows/.test(p.name)
        const v = new Int32Array(p.pos.length / 3)
        for (let i = 0; i < v.length; i++) {
            if (isWindow) { v[i] = -1; continue }
            const k = keyOf(p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2])
            let id = ids.get(k)
            if (id === undefined) { id = parentArr.length; parentArr.push(id); ids.set(k, id) }
            v[i] = id
        }
        vid.push(v)
        if (!isWindow) for (let t = 0; t < p.idx.length; t += 3) { unite(v[p.idx[t]], v[p.idx[t + 1]]); unite(v[p.idx[t]], v[p.idx[t + 2]]) }
    }
    const rootToB = new Map()
    const B = [] // { minY, foot: [[x,z]..], minX.. }
    osmParts.forEach((p, pi) => {
        if (/^windows/.test(p.name)) return
        const v = vid[pi]
        p.bid = new Int32Array(v.length)
        for (let i = 0; i < v.length; i++) {
            const r = find(v[i])
            let b = rootToB.get(r)
            if (b === undefined) { b = B.length; rootToB.set(r, b); B.push({ foot: [], minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity, cx: 0, cz: 0, n: 0 }) }
            p.bid[i] = b
            const x = p.pos[i * 3], y = p.pos[i * 3 + 1], z = p.pos[i * 3 + 2]
            const bb = B[b]
            if (y < 0.3) bb.foot.push([x, z])
            bb.minX = Math.min(bb.minX, x); bb.maxX = Math.max(bb.maxX, x); bb.minZ = Math.min(bb.minZ, z); bb.maxZ = Math.max(bb.maxZ, z)
            bb.cx += x; bb.cz += z; bb.n++
        }
    })
    const baseCache = new Map()
    return {
        count: B.length, list: B,
        base(b, terr) {
            if (baseCache.has(b)) return baseCache.get(b)
            const f = B[b].foot.length ? B[b].foot : [[B[b].cx / B[b].n, B[b].cz / B[b].n]]
            let m = Infinity
            for (const [x, z] of f) m = Math.min(m, terr.sample(x, z))
            baseCache.set(b, m)
            return m
        },
        center(b) { return [B[b].cx / B[b].n, B[b].cz / B[b].n] },
    }
}

function orientBuildings(osmParts, buildings, grid) {
    const n = buildings.count, minY = new Float64Array(n).fill(Infinity), vol = new Float64Array(n)
    const solid = osmParts.filter(p => p.bid)
    for (const p of solid) for (let i = 0; i < p.bid.length; i++) minY[p.bid[i]] = Math.min(minY[p.bid[i]], p.pos[i * 3 + 1])
    for (const p of solid) {
        const P = p.pos
        for (let t = 0; t < p.idx.length; t += 3) {
            const b = p.bid[p.idx[t]], [ox, oz] = buildings.center(b), oy = minY[b]
            const a = p.idx[t] * 3, c1 = p.idx[t + 1] * 3, c2 = p.idx[t + 2] * 3
            const ax = P[a] - ox, ay = P[a + 1] - oy, az = P[a + 2] - oz
            const bx = P[c1] - ox, by = P[c1 + 1] - oy, bz = P[c1 + 2] - oz
            const cx = P[c2] - ox, cy = P[c2 + 1] - oy, cz = P[c2 + 2] - oz
            vol[b] += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6
        }
    }
    const flip = (p, test) => {
        const seen = new Uint8Array(p.pos.length / 3)
        for (let t = 0; t < p.idx.length; t += 3) {
            if (!test(t)) continue
            const i1 = p.idx[t + 1]; p.idx[t + 1] = p.idx[t + 2]; p.idx[t + 2] = i1
            for (let k = 0; k < 3; k++) {
                const v = p.idx[t + k]
                if (seen[v]) continue
                seen[v] = 1
                if (p.nor) for (let j = 0; j < 3; j++) p.nor[v * 3 + j] = -p.nor[v * 3 + j]
                if (p.uv && !p.bid) p.uv[v * 2] = 1 - p.uv[v * 2]
            }
        }
    }
    for (const p of solid) flip(p, (t) => vol[p.bid[p.idx[t]]] < 0)
    for (const p of osmParts.filter(p => !p.bid)) {
        const P = p.pos
        flip(p, (t) => {
            const a = p.idx[t] * 3, b = p.idx[t + 1] * 3, c = p.idx[t + 2] * 3
            const id = grid.lookup((P[a] + P[b] + P[c]) / 3, (P[a + 2] + P[b + 2] + P[c + 2]) / 3)
            return id >= 0 && vol[id] < 0
        })
    }
    return vol.reduce((s, v) => s + (v < 0 ? 1 : 0), 0)
}

function bridgeEnds(P) {
    let cx = 0, cz = 0; const n = P.length / 3
    for (let i = 0; i < P.length; i += 3) { cx += P[i]; cz += P[i + 2] }
    cx /= n; cz /= n
    let sxx = 0, szz = 0, sxz = 0
    for (let i = 0; i < P.length; i += 3) { const dx = P[i] - cx, dz = P[i + 2] - cz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz }
    const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz), ux = Math.cos(ang), uz = Math.sin(ang)
    let lo = Infinity, hi = -Infinity
    for (let i = 0; i < P.length; i += 3) { const s = (P[i] - cx) * ux + (P[i + 2] - cz) * uz; lo = Math.min(lo, s); hi = Math.max(hi, s) }
    return {
        a: [cx + ux * (lo - 4), cz + uz * (lo - 4)], b: [cx + ux * (hi + 4), cz + uz * (hi + 4)],
        t: (x, z) => (((x - cx) * ux + (z - cz) * uz) - lo) / ((hi - lo) || 1),
    }
}

function rigidComponents(p, terr) {
    const n = p.pos.length / 3
    const parent = Int32Array.from({ length: n }, (_, i) => i)
    const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a] } return a }
    for (let t = 0; t < p.idx.length; t += 3) { const a = find(p.idx[t]); parent[find(p.idx[t + 1])] = a; parent[find(p.idx[t + 2])] = a }
    const low = new Map()
    for (let i = 0; i < n; i++) {
        const r = find(i), y = p.pos[i * 3 + 1]
        const g = terr.sample(p.pos[i * 3], p.pos[i * 3 + 2])
        const e = low.get(r) || { minY: Infinity, g: Infinity }
        if (y < e.minY + 0.05) { e.minY = Math.min(e.minY, y); e.g = Math.min(e.g, g) }
        low.set(r, e)
    }
    for (let i = 0; i < n; i++) { const e = low.get(find(i)); p.pos[i * 3 + 1] += e.g - e.minY }
}

function subdivide(p, minEdge, bounds, terr, tol = GROUND_TOL) {
    // adaptive midpoint split: only where the terrain departs from the flat triangle by more than `tol`
    const P = p.pos, N = p.nor, UV = p.uv, I = p.idx
    const op = [], on = [], ou = []
    const push = (v) => { op.push(v[0], v[1], v[2]); if (N) on.push(v[3], v[4], v[5]); if (UV) ou.push(v[6], v[7]) }
    const vert = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2], N ? N[i * 3] : 0, N ? N[i * 3 + 1] : 1, N ? N[i * 3 + 2] : 0, UV ? UV[i * 2] : 0, UV ? UV[i * 2 + 1] : 0]
    const mid = (a, b) => a.map((v, k) => (v + b[k]) / 2)
    const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[2] - b[2]) ** 2
    const inside = (a, b, c) => Math.max(a[0], b[0], c[0]) > bounds[0] && Math.min(a[0], b[0], c[0]) < bounds[2] && Math.max(a[2], b[2], c[2]) > bounds[1] && Math.min(a[2], b[2], c[2]) < bounds[3]
    const g = (v) => terr.sample(v[0], v[2])
    const err = (a, b, c) => {
        const ga = g(a), gb = g(b), gc = g(c)
        let e = 0
        // test a 3x3 barycentric lattice plus edge midpoints
        for (const [u, w] of [[0.5, 0.5], [0, 0.5], [0.5, 0], [1 / 3, 1 / 3], [0.25, 0.25], [0.5, 0.25], [0.25, 0.5], [0.125, 0.75], [0.75, 0.125]]) {
            const x = a[0] + (b[0] - a[0]) * u + (c[0] - a[0]) * w, z = a[2] + (b[2] - a[2]) * u + (c[2] - a[2]) * w
            e = Math.max(e, Math.abs(terr.sample(x, z) - (ga + (gb - ga) * u + (gc - ga) * w)))
        }
        return e
    }
    const rec = (a, b, c, depth) => {
        const ab = d2(a, b), bc = d2(b, c), ca = d2(c, a)
        const e2 = Math.max(ab, bc, ca)
        if (e2 <= minEdge * minEdge || depth > 24 || !inside(a, b, c) || err(a, b, c) <= tol) { push(a); push(b); push(c); return }
        // bisect the longest edge (keeps ribbons from exploding)
        if (ab === e2) { const m = mid(a, b); rec(a, m, c, depth + 1); rec(m, b, c, depth + 1) }
        else if (bc === e2) { const m = mid(b, c); rec(a, b, m, depth + 1); rec(a, m, c, depth + 1) }
        else { const m = mid(c, a); rec(a, b, m, depth + 1); rec(m, b, c, depth + 1) }
    }
    for (let t = 0; t < I.length; t += 3) rec(vert(I[t]), vert(I[t + 1]), vert(I[t + 2]), 0)
    p.pos = Float32Array.from(op); p.nor = N ? Float32Array.from(on) : null; p.uv = UV ? Float32Array.from(ou) : null
    p.idx = Uint32Array.from({ length: op.length / 3 }, (_, i) => i)
}

function waterLevel(waterParts, terr) {
    const samples = []
    for (const p of waterParts) for (let t = 0; t < p.idx.length; t += 3) {
        const a = p.idx[t], b = p.idx[t + 1], c = p.idx[t + 2]
        const x = (p.pos[a * 3] + p.pos[b * 3] + p.pos[c * 3]) / 3, z = (p.pos[a * 3 + 2] + p.pos[b * 3 + 2] + p.pos[c * 3 + 2]) / 3
        if (terr.inside(x, z)) samples.push(terr.sample(x, z))
    }
    samples.sort((a, b) => a - b)
    return samples.length ? samples[Math.floor(samples.length * 0.2)] : 0
}
