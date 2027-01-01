// Diagnostic: colour map of (model roof - lidar roof) over a window. node scripts/roof_diff_map.mjs x0 z0 x1 z1 out.ppm
import fs from 'node:fs'
import path from 'node:path'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname))
const [X0, Z0, X1, Z1] = process.argv.slice(2, 6).map(Number), OUTF = process.argv[6]
await MeshoptDecoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'static/tiles/manifest.json')))
const R = 1, W = Math.ceil((X1 - X0) / R), H = Math.ceil((Z1 - Z0) / R)
const top = new Float32Array(W * H).fill(NaN)
for (const t of man.tiles) {
    if (t.key === 'far' || t.bounds[3] < X0 || t.bounds[0] > X1 || t.bounds[5] < Z0 || t.bounds[2] > Z1) continue
    const doc = await io.read(path.join(ROOT, 'static/tiles', t.file))
    for (const node of doc.getRoot().listNodes()) {
        const ex = node.getExtras() || {}
        if (!node.getMesh() || (ex.kind !== 'hero' && ex.kind !== 'osmb')) continue
        const m = node.getWorldMatrix()
        for (const prim of node.getMesh().listPrimitives()) {
            const P = prim.getAttribute('POSITION'), I = prim.getIndices(), n = I ? I.getCount() : P.getCount(), v = [0, 0, 0]
            const w = (i) => { P.getElement(i, v); return [m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]] }
            for (let q = 0; q < n; q += 3) {
                const a = w(I ? I.getScalar(q) : q), b = w(I ? I.getScalar(q + 1) : q + 1), c = w(I ? I.getScalar(q + 2) : q + 2)
                const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]); if (Math.abs(d) < 1e-6) continue
                const xa = Math.max(0, Math.floor((Math.min(a[0], b[0], c[0]) - X0) / R)), xb = Math.min(W - 1, Math.floor((Math.max(a[0], b[0], c[0]) - X0) / R))
                const za = Math.max(0, Math.floor((Math.min(a[2], b[2], c[2]) - Z0) / R)), zb = Math.min(H - 1, Math.floor((Math.max(a[2], b[2], c[2]) - Z0) / R))
                for (let j = za; j <= zb; j++) for (let i = xa; i <= xb; i++) {
                    const x = X0 + (i + .5) * R, z = Z0 + (j + .5) * R
                    const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d, l3 = 1 - l1 - l2
                    if (l1 < 0 || l2 < 0 || l3 < 0) continue
                    const y = l1 * a[1] + l2 * b[1] + l3 * c[1]
                    if (!(top[j * W + i] >= y)) top[j * W + i] = y
                }
            }
        }
    }
}
const dm = JSON.parse(fs.readFileSync(path.join(ROOT, 'raw/dsm_bld.json'))), db = fs.readFileSync(path.join(ROOT, 'raw/dsm_bld.bin')), d05 = new Float32Array(db.buffer, db.byteOffset, db.byteLength / 4)
const lid = (x, z) => { let mx = NaN; for (const dx of [0, .5]) for (const dz of [0, .5]) { const v = d05[Math.floor((z + dz - dm.z0) / dm.res) * dm.nx + Math.floor((x + dx - dm.x0) / dm.res)]; if (v === v && !(v <= mx)) mx = v } return mx }
const out = Buffer.alloc(W * H * 3)
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const h = top[j * W + i], L = lid(X0 + i * R, Z0 + j * R), o = (j * W + i) * 3
    if (h === h && L === L) { const e = Math.max(-6, Math.min(6, h - L)); if (Math.abs(e) <= 0.5) out.set([40, 200, 60], o); else if (e > 0) out.set([255, 60 + Math.round(120 * (1 - e / 6)), 60], o); else out.set([60, 60 + Math.round(120 * (1 + e / 6)), 255], o) }
    else if (h === h) out.set([120, 120, 120], o)   // model roof, no lidar building return
    else if (L === L) out.set([250, 250, 250], o)   // lidar building, no model
}
fs.writeFileSync(OUTF, Buffer.concat([Buffer.from(`P6 ${W} ${H} 255\n`), out]))
