// Measures the horizontal offset between the district model's building footprints and lidar building returns,
// in several windows (a constant offset = datum shift; an offset that grows with distance = scale/projection error).
import fs from 'node:fs'
import path from 'node:path'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname))
await MeshoptDecoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'static/tiles/manifest.json')))
const dm = JSON.parse(fs.readFileSync(path.join(ROOT, 'raw/dsm_bld.json'))), db = fs.readFileSync(path.join(ROOT, 'raw/dsm_bld.bin')), d05 = new Float32Array(db.buffer, db.byteOffset, db.byteLength / 4)
const lidar = (x, z) => { const i = Math.floor((x - dm.x0) / dm.res), k = Math.floor((z - dm.z0) / dm.res); return i >= 0 && k >= 0 && i < dm.nx && k < dm.nz && d05[k * dm.nx + i] === d05[k * dm.nx + i] }
const R = 1, G = 1600 * 2 + 1
const model = new Uint8Array(3400 * 2000), MX0 = -1750, MZ0 = -950, MW = 3400
for (const t of man.tiles) {
    if (t.key === 'far') continue
    const doc = await io.read(path.join(ROOT, 'static/tiles', t.file))
    for (const node of doc.getRoot().listNodes()) {
        const ex = node.getExtras() || {}
        if (!node.getMesh() || ex.kind !== 'osmb') continue   // generic blocks only (heroes were placed separately)
        const m = node.getWorldMatrix()
        for (const prim of node.getMesh().listPrimitives()) {
            if (/glass/i.test(prim.getMaterial()?.getName() || '')) continue
            const P = prim.getAttribute('POSITION'), I = prim.getIndices(), n = I ? I.getCount() : P.getCount(), v = [0, 0, 0]
            const w = (i) => { P.getElement(i, v); return [m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13]] }
            for (let q = 0; q < n; q += 3) {
                const a = w(I ? I.getScalar(q) : q), b = w(I ? I.getScalar(q + 1) : q + 1), c = w(I ? I.getScalar(q + 2) : q + 2)
                const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]); if (Math.abs(d) < 1e-6) continue
                for (let z = Math.floor(Math.min(a[1], b[1], c[1])); z <= Math.max(a[1], b[1], c[1]); z++) for (let x = Math.floor(Math.min(a[0], b[0], c[0])); x <= Math.max(a[0], b[0], c[0]); x++) {
                    const px = x + .5, pz = z + .5
                    const l1 = ((b[1] - c[1]) * (px - c[0]) + (c[0] - b[0]) * (pz - c[1])) / d, l2 = ((c[1] - a[1]) * (px - c[0]) + (a[0] - c[0]) * (pz - c[1])) / d
                    if (l1 < 0 || l2 < 0 || l1 + l2 > 1) continue
                    const o = (z - MZ0) * MW + (x - MX0); if (o >= 0 && o < model.length) model[o] = 1
                }
            }
        }
    }
}
const windows = { 'west (Allston)': [-1500, -400, -900, 100], 'BU central': [-300, -150, 300, 250], 'east (Kenmore)': [600, -50, 1100, 400], 'south (Brookline)': [-600, 300, 0, 750], 'north (Cambridge)': [0, -700, 700, -350] }
// global fit over all windows, 0.25 m steps around the coarse answer
{
    let best = { iou: -1 }
    for (let dz = -3; dz <= 3; dz += 0.25) for (let dx = -3; dx <= 3; dx += 0.25) {
        let inter = 0, uni = 0
        for (const [x0, z0, x1, z1] of Object.values(windows)) for (let z = z0; z < z1; z += 2) for (let x = x0; x < x1; x += 2) {
            const M = model[(Math.floor(z - dz) - MZ0) * MW + (Math.floor(x - dx) - MX0)] === 1, L = lidar(x + .25, z + .25)
            if (M && L) inter++; if (M || L) uni++
        }
        if (inter / uni > best.iou) best = { iou: inter / uni, dx, dz }
    }
    console.log(`GLOBAL shift dx ${best.dx} m, dz ${best.dz} m, IoU ${best.iou.toFixed(3)}`)
    if (process.argv.includes('--write')) {
        const p = path.join(ROOT, 'scripts/district_shift.json')
        const prev = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p)) : { dx: 0, dz: 0 }
        fs.writeFileSync(p, JSON.stringify({ dx: +(prev.dx + best.dx).toFixed(2), dz: +(prev.dz + best.dz).toFixed(2), note: 'district model -> lidar/OSM registration (scripts/register_district.mjs)' }, null, 1))
        console.log('wrote scripts/district_shift.json')
    }
}
for (const [name, [x0, z0, x1, z1]] of Object.entries(windows)) {
    let best = { iou: -1 }
    for (let dz = -10; dz <= 10; dz += 0.5) for (let dx = -10; dx <= 10; dx += 0.5) {
        let inter = 0, uni = 0
        for (let z = z0; z < z1; z += 2) for (let x = x0; x < x1; x += 2) {
            const M = model[(Math.floor(z - dz) - MZ0) * MW + (Math.floor(x - dx) - MX0)] === 1
            const L = lidar(x + .25, z + .25)
            if (M && L) inter++
            if (M || L) uni++
        }
        const iou = inter / (uni || 1)
        if (iou > best.iou) best = { iou, dx, dz }
    }
    let inter0 = 0, uni0 = 0
    for (let z = z0; z < z1; z += 2) for (let x = x0; x < x1; x += 2) { const M = model[(Math.floor(z) - MZ0) * MW + (Math.floor(x) - MX0)] === 1, L = lidar(x + .25, z + .25); if (M && L) inter0++; if (M || L) uni0++ }
    console.log(`${name.padEnd(20)} best shift model->lidar dx ${best.dx.toFixed(1)} m, dz ${best.dz.toFixed(1)} m   IoU ${(inter0 / uni0).toFixed(2)} -> ${best.iou.toFixed(2)}`)
}
