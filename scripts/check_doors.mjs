// Door check: visits every modelled door in the shipped tiles and tests it against the shipped terrain.
//
//   node scripts/check_doors.mjs            # report
//   node scripts/check_doors.mjs --fix      # also write terrain cuts/fills to scripts/terrain_fixes.json
//
// Run after ANY terrain or detail change (grading one door can bury or float another), then rebuild:
//   npm run district   (build -> check --fix -> build -> check, until clean)
import fs from 'node:fs'
import path from 'node:path'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
import { Terrain } from './lib/terrain.mjs'

const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const FIX = process.argv.includes('--fix')
const TOL = { buried: 0.05, floatNoSteps: 0.25, stepGap: 0.3 }

await MeshoptDecoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
const terrain = Terrain.load(path.join(ROOT, 'static/data/terrain4'))
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'static/tiles/manifest.json'), 'utf8'))

// ------------------------------------------------------------------------------------ gather hero geometry + doors
const heroes = new Map() // key -> { tris: Float32Array list, doors: [...] }
for (const t of manifest.tiles.filter(t => t.heroes.length)) {
    const doc = await io.read(path.join(ROOT, 'static/tiles', t.file))
    for (const node of doc.getRoot().listNodes()) {
        const key = node.getExtras()?.hero
        if (!key || !node.getMesh()) continue
        const m = node.getWorldMatrix()
        const h = heroes.get(key) || { tris: [], doorTris: [] }
        for (const prim of node.getMesh().listPrimitives()) {
            const P = prim.getAttribute('POSITION')
            const idx = prim.getIndices()
            const n = idx ? idx.getCount() : P.getCount()
            const v = [0, 0, 0]
            const world = (i) => { P.getElement(i, v); return [m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]] }
            const isDoor = prim.getExtras()?.door || /door/i.test(prim.getMaterial()?.getName() || '')
            for (let k = 0; k < n; k += 3) {
                const a = world(idx ? idx.getScalar(k) : k), b = world(idx ? idx.getScalar(k + 1) : k + 1), c = world(idx ? idx.getScalar(k + 2) : k + 2)
                h.tris.push([a, b, c])
                if (isDoor) h.doorTris.push([a, b, c])
            }
        }
        heroes.set(key, h)
    }
}

// ------------------------------------------------------------------------------------ helpers
function triNormal([a, b, c]) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    const l = Math.hypot(...n) || 1
    return { n: n.map(x => x / l), area: l / 2 }
}
function components(tris) {
    // group door triangles that share (welded) vertices or overlap within 0.3 m
    const key = (p) => p.map(v => Math.round(v * 20)).join(',')
    const parent = tris.map((_, i) => i)
    const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a] } return a }
    const owner = new Map()
    tris.forEach((t, i) => t.forEach(p => { const k = key(p); if (owner.has(k)) parent[find(i)] = find(owner.get(k)); else owner.set(k, i) }))
    const groups = new Map()
    tris.forEach((t, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(t) })
    // merge groups whose boxes overlap (door leaves + frame + handles are separate islands)
    let boxes = [...groups.values()].map(ts => ({ ts, bb: bbox(ts) }))
    let merged = true
    while (merged) {
        merged = false
        outer: for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
            const A = boxes[i].bb, B = boxes[j].bb, e = 0.3
            if (A[0] - e < B[3] && A[3] + e > B[0] && A[1] - e < B[4] && A[4] + e > B[1] && A[2] - e < B[5] && A[5] + e > B[2]) {
                boxes[i] = { ts: boxes[i].ts.concat(boxes[j].ts), bb: bbox(boxes[i].ts.concat(boxes[j].ts)) }
                boxes.splice(j, 1); merged = true; break outer
            }
        }
    }
    return boxes
}
function bbox(ts) {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    for (const t of ts) for (const p of t) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], p[k]); b[k + 3] = Math.max(b[k + 3], p[k]) }
    return b
}
class SurfaceIndex {
    // upward-facing triangles in a 1 m grid; surfaceBelow returns the highest walking surface <= yMax
    constructor(tris) {
        this.g = new Map()
        for (const t of tris) {
            const { n } = triNormal(t)
            if (n[1] < 0.5) continue
            const bb = bbox([t])
            for (let x = Math.floor(bb[0]); x <= Math.floor(bb[3]); x++) for (let z = Math.floor(bb[2]); z <= Math.floor(bb[5]); z++) {
                const k = x * 100000 + z
                if (!this.g.has(k)) this.g.set(k, [])
                this.g.get(k).push(t)
            }
        }
    }
    surfaceBelow(x, z, yMax) {
        let best = null
        for (const [a, b, c] of this.g.get(Math.floor(x) * 100000 + Math.floor(z)) || []) {
            const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2])
            if (Math.abs(d) < 1e-9) continue
            const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d
            const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d
            const l3 = 1 - l1 - l2
            if (l1 < -1e-4 || l2 < -1e-4 || l3 < -1e-4) continue
            const y = l1 * a[1] + l2 * b[1] + l3 * c[1]
            if (y <= yMax && (best === null || y > best)) best = y
        }
        return best
    }
}

// ------------------------------------------------------------------------------------ check
const rows = []
const fixes = []
for (const [key, h] of [...heroes].sort()) {
    const idx = new SurfaceIndex(h.tris)
    const hb = bbox(h.tris)
    const center = [(hb[0] + hb[3]) / 2, (hb[2] + hb[5]) / 2]
    const doors = components(h.doorTris).filter(d => d.bb[1] < hb[1] + 8) // ground-floor doors only
    if (!doors.length) { rows.push({ key, door: '-', status: 'NO DOORS MODELLED' }); continue }
    doors.forEach((d, di) => {
        const bb = d.bb
        const sill = bb[1]
        const cx = (bb[0] + bb[3]) / 2, cz = (bb[2] + bb[5]) / 2
        // outward: area-weighted horizontal normal, signed away from the building centre
        let nx = 0, nz = 0
        for (const t of d.ts) { const { n, area } = triNormal(t); if (Math.abs(n[1]) < 0.5) { nx += Math.abs(n[0]) * area; nz += Math.abs(n[2]) * area } }
        let out = nx > nz ? [Math.sign(cx - center[0]) || 1, 0] : [0, Math.sign(cz - center[1]) || 1]
        // refine: use the signed average normal if it agrees with the centre test
        let sx = 0, sz = 0
        for (const t of d.ts) { const { n, area } = triNormal(t); sx += n[0] * area; sz += n[2] * area }
        const sl = Math.hypot(sx, sz)
        if (sl > 1e-6 && (sx * out[0] + sz * out[1]) > 0) out = [sx / sl, sz / sl]
        const halfDepth = Math.abs(out[0]) * (bb[3] - bb[0]) / 2 + Math.abs(out[1]) * (bb[5] - bb[2]) / 2
        const fx = cx + out[0] * (halfDepth + 0.15), fz = cz + out[1] * (halfDepth + 0.15)

        let level = sill, lastStep = null, buriedStep = null, firstG = null, firstS = null, endG = null
        for (let s = 0; s <= 6; s += 0.25) {
            const x = fx + out[0] * s, z = fz + out[1] * s
            const g = terrain.sample(x, z)
            const surf = idx.surfaceBelow(x, z, level + 0.35)
            if (s === 0) { firstG = g; firstS = surf }
            if (surf !== null && surf > g - 0.5 && surf < level + 0.35) {
                if (surf < g - TOL.buried) { buriedStep = { s, surf, g }; break }
                if (surf > g + 0.02) { lastStep = { s, surf, g, x, z }; level = surf; continue }
            }
            endG = { s, g, x, z }
            break
        }
        let status = 'OK', amount = 0, fix = null
        const id = `${key}#${di}`
        if (firstG > sill + TOL.buried) {
            status = 'BURIED ENTRANCE'; amount = firstG - sill
            fix = { id, x: fx + out[0] * 0.6, z: fz + out[1] * 0.6, r: 2.2, level: sill - 0.02, mode: 'cut' }
        } else if (buriedStep) {
            status = 'BURIED STEPS'; amount = buriedStep.g - buriedStep.surf
            fix = { id, x: fx + out[0] * (buriedStep.s + 0.5), z: fz + out[1] * (buriedStep.s + 0.5), r: 1.5, level: buriedStep.surf - 0.02, mode: 'cut' }
        } else if (!lastStep && (firstS === null || firstS <= firstG + 0.02) && sill - firstG > TOL.floatNoSteps) {
            status = 'FLOATING ENTRANCE'; amount = sill - firstG
            fix = { id, x: fx + out[0] * 1.5, z: fz + out[1] * 1.5, r: 2.0, level: sill - 0.02, mode: 'fill' }
        } else if (lastStep && endG && lastStep.surf - endG.g > TOL.stepGap) {
            status = 'FLOATING STEPS'; amount = lastStep.surf - endG.g
            fix = { id, x: endG.x + out[0] * 0.8, z: endG.z + out[1] * 0.8, r: 1.6, level: lastStep.surf - 0.17, mode: 'fill' }
        }
        rows.push({ key, door: di, x: cx.toFixed(1), z: cz.toFixed(1), sill: sill.toFixed(2), ground: firstG.toFixed(2), steps: lastStep ? (lastStep.s + 0.25).toFixed(2) + ' m' : '-', status, amount: amount ? amount.toFixed(2) + ' m' : '' })
        if (fix) fixes.push(fix)
    })
}

console.table(rows)
const bad = rows.filter(r => r.status !== 'OK' && r.status !== 'NO DOORS MODELLED')
console.log(`doors checked: ${rows.filter(r => r.door !== '-').length}, problems: ${bad.length}, buildings without modelled doors: ${rows.filter(r => r.door === '-').map(r => r.key).join(', ') || 'none'}`)
if (FIX && fixes.length) {
    const p = path.join(ROOT, 'scripts/terrain_fixes.json')
    const prev = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : []
    const byId = new Map(prev.map(f => [f.id, f]))
    // a door that fails again gets a wider repair
    for (const f of fixes) { const old = byId.get(f.id); if (old) f.r = Math.max(f.r, old.r + 1); byId.set(f.id, f) }
    fs.writeFileSync(p, JSON.stringify([...byId.values()], null, 1))
    console.log(`wrote ${fixes.length} fixes -> scripts/terrain_fixes.json (${byId.size} total). Rebuild, then run this check again.`)
}
process.exitCode = bad.length ? 1 : 0
