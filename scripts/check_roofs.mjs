// Roof check: every roof in the shipped tiles against USGS 3DEP building-class lidar (raw/dsm_bld.bin).
//
//   node scripts/check_roofs.mjs          # report
//   node scripts/check_roofs.mjs --fix    # write vertical remaps to scripts/roof_fixes.json, then rebuild + re-run
//
// A roof passes when >= 85% of its compared 1 m cells are within 0.5 m of the lidar.
// Cells on roof edges and height steps are skipped (a half-covered cell is not a height error).
import fs from 'node:fs'
import path from 'node:path'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'

const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const FIX = process.argv.includes('--fix') || process.argv.includes('--fix-blocks')
const BLOCKS_ONLY = process.argv.includes('--fix-blocks')
const PASS_FRAC = 0.85, TOL = 0.5, RES = 1.0, MIN_CELLS = 12

await MeshoptDecoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'static/tiles/manifest.json'), 'utf8'))
const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'raw/district_index.json'), 'utf8'))
const campus = JSON.parse(fs.readFileSync(path.join(ROOT, 'static/data/campus.json'), 'utf8'))

// ---------------------------------------------------------------------------- lidar DSM at 1 m (max of 2x2)
const dm = JSON.parse(fs.readFileSync(path.join(ROOT, 'raw/dsm_bld.json'), 'utf8'))
const dbuf = fs.readFileSync(path.join(ROOT, 'raw/dsm_bld.bin'))
const d05 = new Float32Array(dbuf.buffer, dbuf.byteOffset, dbuf.byteLength / 4)
const k = Math.round(RES / dm.res)
const DNX = Math.floor(dm.nx / k), DNZ = Math.floor(dm.nz / k)
const dsm = new Float32Array(DNX * DNZ).fill(NaN)
for (let z = 0; z < DNZ; z++) for (let x = 0; x < DNX; x++) {
    let m = NaN
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) { const v = d05[(z * k + a) * dm.nx + x * k + b]; if (v === v && !(v <= m)) m = v }
    dsm[z * DNX + x] = m
}
const lidarAt = (cx, cz) => { const i = Math.floor((cx - dm.x0) / RES), j = Math.floor((cz - dm.z0) / RES); return i < 0 || j < 0 || i >= DNX || j >= DNZ ? NaN : dsm[j * DNX + i] }

// ---------------------------------------------------------------------------- collect roof units from the tiles
const units = [] // { key, kind, tris: [[a,b,c]...] }
for (const t of manifest.tiles) {
    if (t.key === 'far') continue
    const doc = await io.read(path.join(ROOT, 'static/tiles', t.file))
    const osm = []
    for (const node of doc.getRoot().listNodes()) {
        const mesh = node.getMesh()
        if (!mesh) continue
        const ex = node.getExtras() || {}
        if (ex.kind !== 'hero' && ex.kind !== 'osmb') continue
        const m = node.getWorldMatrix()
        const tris = []
        for (const prim of mesh.listPrimitives()) {
            if (ex.kind === 'osmb' && /glass/i.test(prim.getMaterial()?.getName() || '')) continue // windows are separate quads
            const P = prim.getAttribute('POSITION'), I = prim.getIndices(), n = I ? I.getCount() : P.getCount()
            const v = [0, 0, 0]
            const w = (i) => { P.getElement(i, v); return [m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]] }
            for (let q = 0; q < n; q += 3) tris.push([w(I ? I.getScalar(q) : q), w(I ? I.getScalar(q + 1) : q + 1), w(I ? I.getScalar(q + 2) : q + 2)])
        }
        if (ex.kind === 'hero') units.push({ key: ex.hero, kind: 'hero', tris })
        else osm.push(...tris)
    }
    for (const comp of splitComponents(osm)) units.push({ key: null, kind: 'osm', tris: comp })
}

// ---------------------------------------------------------------------------- evaluate
const results = []
for (const u of units) {
    const r = evaluate(u)
    if (r) results.push(r)
}
const heroes = results.filter(r => r.kind === 'hero').sort((a, b) => a.key.localeCompare(b.key))
const osm = results.filter(r => r.kind === 'osm')

console.log('\nHero buildings (compared 1 m roof cells vs USGS 3DEP 2021 building returns)')
console.table(heroes.map(r => ({
    building: r.key, 'model roof': r.modelTop.toFixed(1) + ' m', 'lidar roof': isFinite(r.lidarTop) ? r.lidarTop.toFixed(1) + ' m' : '-',
    'median off': fmt(r.median), 'within 0.5 m': pct(r.within), cells: r.cells, 'lidar coverage': pct(r.coverage), result: r.status,
})))
const osmChecked = osm.filter(r => r.status !== 'NO LIDAR')
const osmPass = osmChecked.filter(r => r.status === 'PASS')
console.log(`\nGeneric OSM blocks: ${osm.length} roofs, ${osmChecked.length} with lidar, ${osmPass.length} pass (${pct(osmPass.length / (osmChecked.length || 1))})`)
const worst = osmChecked.filter(r => r.status !== 'PASS').sort((a, b) => Math.abs(b.median) - Math.abs(a.median)).slice(0, 15)
console.table(worst.map(r => ({ near: r.name, x: r.cx.toFixed(0), z: r.cz.toFixed(0), 'model roof': r.modelTop.toFixed(1), 'lidar roof': r.lidarTop.toFixed(1), 'median off': fmt(r.median), 'within 0.5 m': pct(r.within) })))

if (FIX) {
    const p = path.join(ROOT, 'scripts/roof_fixes.json')
    const fixes = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {}
    fixes.osm ||= []
    let nh = 0, no = 0
    for (const r of heroes) {
        if (BLOCKS_ONLY || r.status !== 'FAIL' || !r.levels.length) continue
        const base = index.heroes[r.key]?.base ?? 0
        const knots = r.levels.map(l => [+(l.model - base).toFixed(3), +(l.lidar - base).toFixed(3)]).sort((a, b) => a[0] - b[0])
        for (let i = 1; i < knots.length; i++) knots[i][1] = Math.max(knots[i][1], knots[i - 1][1] + 0.1) // monotonic
        fixes[r.key] = { yMaps: [...(fixes[r.key]?.yMaps || []), knots] }
        nh++
    }
    for (const r of osmChecked) {
        if (r.status !== 'FAIL' || r.cells < MIN_CELLS) continue
        // scale so the MEDIAN roof error goes to zero (robust for buildings whose real roof steps)
        const h0 = r.modelTop - r.base, h1 = r.modelTop - r.median - r.base
        if (h0 < 2 || h1 < 2) continue
        const prev = fixes.osm.find(f => Math.hypot(f.x - r.cx, f.z - r.cz) < 1.5)
        const scale = +(h1 / h0).toFixed(4)
        if (prev) prev.scale = +(prev.scale * scale).toFixed(4)
        else fixes.osm.push({ x: +r.cx.toFixed(2), z: +r.cz.toFixed(2), scale })
        no++
    }
    fs.writeFileSync(p, JSON.stringify(fixes, null, 1))
    console.log(`\nwrote ${nh} hero remaps and ${no} block rescales -> scripts/roof_fixes.json. Rebuild, then run the roof AND door checks again.`)
}
process.exitCode = heroes.some(r => r.status === 'FAIL') ? 1 : 0

// ============================================================================ helpers
function fmt(v) { return isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(2) + ' m' : '-' }
function pct(v) { return isFinite(v) ? Math.round(v * 100) + '%' : '-' }

function evaluate(u) {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity, base = Infinity, cx = 0, cz = 0, n = 0
    for (const t of u.tris) for (const p of t) {
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2])
        base = Math.min(base, p[1]); cx += p[0]; cz += p[2]; n++
    }
    cx /= n; cz /= n
    const W = Math.ceil((maxX - minX) / RES) + 1, H = Math.ceil((maxZ - minZ) / RES) + 1
    if (W * H > 4e6) return null
    const top = new Float32Array(W * H).fill(-Infinity)
    for (const [a, b, c] of u.tris) {
        const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
        const ny = e1[2] * e2[0] - e1[0] * e2[2], len = Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], ny, e1[0] * e2[1] - e1[1] * e2[0])
        if (!len || Math.abs(ny / len) < 0.25) continue // walls
        const x0 = Math.floor((Math.min(a[0], b[0], c[0]) - minX) / RES), x1 = Math.floor((Math.max(a[0], b[0], c[0]) - minX) / RES)
        const z0 = Math.floor((Math.min(a[2], b[2], c[2]) - minZ) / RES), z1 = Math.floor((Math.max(a[2], b[2], c[2]) - minZ) / RES)
        const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2])
        if (Math.abs(d) < 1e-9) continue
        for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
            const x = minX + (i + 0.5) * RES, z = minZ + (j + 0.5) * RES
            const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d, l3 = 1 - l1 - l2
            if (l1 < 0 || l2 < 0 || l3 < 0) continue
            const y = l1 * a[1] + l2 * b[1] + l3 * c[1]
            if (y > top[j * W + i]) top[j * W + i] = y
        }
    }
    // roof cells: > 2 m above the building's base, interior (all 8 neighbours roof, no step > 0.75 m)
    const roof = (i, j) => i >= 0 && j >= 0 && i < W && j < H && top[j * W + i] > base + 2
    let cells = 0, within = 0, lidarCells = 0, interior = 0, modelTop = -Infinity, lidarTop = -Infinity
    const diffs = [], pairs = []
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        if (!roof(i, j)) continue
        const h = top[j * W + i]
        modelTop = Math.max(modelTop, h)
        let ok = true
        for (let dj = -1; dj <= 1 && ok; dj++) for (let di = -1; di <= 1; di++) if (!roof(i + di, j + dj) || Math.abs(top[(j + dj) * W + i + di] - h) > 0.75) { ok = false; break }
        if (!ok) continue
        interior++
        const L = lidarAt(minX + (i + 0.5) * RES, minZ + (j + 0.5) * RES)
        if (!(L === L)) continue
        lidarCells++
        cells++
        const e = h - L
        diffs.push(e); pairs.push([h, L])
        lidarTop = Math.max(lidarTop, L)
        if (Math.abs(e) <= TOL) within++
    }
    if (!interior) return null
    diffs.sort((a, b) => a - b)
    const coverage = lidarCells / interior
    const status = cells < MIN_CELLS || coverage < 0.3 ? 'NO LIDAR' : within / cells >= PASS_FRAC ? 'PASS' : 'FAIL'
    const name = u.kind === 'osm' ? nearestName(cx, cz) : null
    return { key: u.key, kind: u.kind, name, cx, cz, base, modelTop, lidarTop, cells, within: cells ? within / cells : NaN, median: diffs.length ? diffs[Math.floor(diffs.length / 2)] : NaN, coverage, status, levels: levels(pairs) }
}

function levels(pairs) {
    // cluster model roof heights into levels (gaps > 1.5 m) and pair each with the lidar median
    if (!pairs.length) return []
    const s = pairs.slice().sort((a, b) => a[0] - b[0])
    const groups = [[s[0]]]
    for (let i = 1; i < s.length; i++) (s[i][0] - s[i - 1][0] > 1.5 ? groups.push([s[i]]) && groups : groups).at(-1).push(s[i])
    return groups.filter(g => g.length >= 6).map(g => {
        const m = g.map(p => p[0]).sort((a, b) => a - b), l = g.map(p => p[1]).sort((a, b) => a - b)
        return { model: m[m.length >> 1], lidar: l[l.length >> 1], n: g.length }
    })
}

function splitComponents(tris) {
    const key = (p) => `${Math.round(p[0] * 50)},${Math.round(p[1] * 50)},${Math.round(p[2] * 50)}`
    const parent = tris.map((_, i) => i)
    const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a] } return a }
    const owner = new Map()
    tris.forEach((t, i) => t.forEach(p => { const k = key(p); const o = owner.get(k); if (o === undefined) owner.set(k, i); else { const a = find(i), b = find(o); if (a !== b) parent[a] = b } }))
    const g = new Map()
    tris.forEach((t, i) => { const r = find(i); if (!g.has(r)) g.set(r, []); g.get(r).push(t) })
    return [...g.values()].filter(ts => ts.length >= 4)
}

function nearestName(x, z) {
    let best = null, bd = 60
    for (const b of campus.buildings) {
        if (!b.n) continue
        const d = Math.hypot(b.o[0] - x, b.o[1] - z)
        if (d < bd) { bd = d; best = b.n }
    }
    return best || ''
}
