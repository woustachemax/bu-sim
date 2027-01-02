import fs from 'node:fs'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
import * as THREE from 'three'
import { MeshBVH } from 'three-mesh-bvh'

await MeshoptDecoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
const only = process.argv[2] ? new Set(process.argv[2].split(',')) : null
const manifest = JSON.parse(fs.readFileSync('static/tiles/manifest.json', 'utf8'))
const tris = (prim, m) => {
    const acc = prim.getAttribute('POSITION'), I = prim.getIndices()?.getArray()
    const cnt = acc.getCount(), P = new Float32Array(cnt * 3), el = [0, 0, 0]
    for (let i = 0; i < cnt; i++) { acc.getElement(i, el); const [x, y, z] = el; P[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]; P[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; P[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14] }
    const n = I ? I.length : P.length / 3, out = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) { const v = I ? I[i] : i; out[i * 3] = P[v * 3]; out[i * 3 + 1] = P[v * 3 + 1]; out[i * 3 + 2] = P[v * 3 + 2] }
    return out
}
const total = { windows: 0, proud: 0, buried: 0, loose: 0, buildings: 0, bare: 0, bareArea: 0, area: 0 }
const bareList = []
for (const t of manifest.tiles) {
    if (t.key === 'far' || (only && !only.has(t.key))) continue
    const doc = await io.read('static/tiles/' + t.file)
    const walls = [], wins = [], mats = {}
    for (const node of doc.getRoot().listNodes()) {
        if (node.getExtras()?.kind !== 'osmb' || !node.getMesh()) continue
        for (const prim of node.getMesh().listPrimitives()) {
            const name = prim.getMaterial()?.getName() || ''
            const arr = tris(prim, node.getWorldMatrix())
            mats[name] = (mats[name] || 0) + arr.length / 9
            if (name === 'b2_glass') wins.push(arr); else walls.push(arr)
        }
    }
    if (!walls.length) continue
    const W = new Float32Array(walls.reduce((s, a) => s + a.length, 0)); let o = 0
    for (const a of walls) { W.set(a, o); o += a.length }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(W, 3))
    const nT = W.length / 9
    const parent = Int32Array.from({ length: nT }, (_, i) => i)
    const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a] } return a }
    const vmap = new Map()
    for (let i = 0; i < nT * 3; i++) {
        const k = `${Math.round(W[i * 3] * 50)},${Math.round(W[i * 3 + 1] * 50)},${Math.round(W[i * 3 + 2] * 50)}`
        const tri = Math.floor(i / 3)
        if (vmap.has(k)) { const a = find(vmap.get(k)), b = find(tri); if (a !== b) parent[b] = a } else vmap.set(k, tri)
    }
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3(), E1 = new THREE.Vector3(), E2 = new THREE.Vector3()
    const bArea = new Map(), bWin = new Map(), bBox = new Map()
    for (let i = 0; i < nT; i++) {
        A.fromArray(W, i * 9); B.fromArray(W, i * 9 + 3); C.fromArray(W, i * 9 + 6)
        N.crossVectors(E1.subVectors(B, A), E2.subVectors(C, A))
        const area = N.length() / 2
        if (Math.abs(N.normalize().y) > 0.3) continue
        const r = find(i)
        bArea.set(r, (bArea.get(r) || 0) + area)
        const bb = bBox.get(r) || [Infinity, Infinity, -Infinity, -Infinity]
        bb[0] = Math.min(bb[0], A.x); bb[1] = Math.min(bb[1], A.z); bb[2] = Math.max(bb[2], A.x); bb[3] = Math.max(bb[3], A.z)
        bBox.set(r, bb)
    }
    const bvh = new MeshBVH(geo, { indirect: true })
    const idxOf = (fi) => fi
    const ray = new THREE.Ray(), target = {}
    let st = { windows: 0, proud: 0, buried: 0, loose: 0 }
    for (const a of wins) for (let i = 0; i < a.length; i += 9) {
        A.fromArray(a, i); B.fromArray(a, i + 3); C.fromArray(a, i + 6)
        N.crossVectors(E1.subVectors(B, A), E2.subVectors(C, A)).normalize()
        const c = A.clone().add(B).add(C).multiplyScalar(1 / 3)
        st.windows++
        ray.set(c.clone().addScaledVector(N, 0.002), N)
        const front = bvh.raycastFirst(ray, THREE.DoubleSide, 0, 0.6)
        ray.set(c.clone().addScaledVector(N, -0.002), N.clone().negate())
        const back = bvh.raycastFirst(ray, THREE.DoubleSide, 0, 0.6)
        const near = bvh.closestPointToPoint(c, {}, 0, 50)
        if (near) { const d = near.distance; const k = front ? 'buriedDepth' : back ? 'proudGap' : 'looseDist'; (st[k] ||= []).push(d) }
        if (front) st.buried++
        else if (back) st.proud++
        else st.loose++
        const hit = bvh.closestPointToPoint(c, target, 0, 1.0)
        if (hit && !front) { const r = find(idxOf(hit.faceIndex)); bWin.set(r, (bWin.get(r) || 0) + 1) }
    }
    let bare = 0, bareArea = 0, area = 0
    for (const [r, ar] of bArea) {
        if (ar < 60) continue
        area += ar
        total.buildings++
        if (!bWin.get(r)) { bare++; bareArea += ar; const bb = bBox.get(r); bareList.push([t.key, Math.round(ar), Math.round((bb[0] + bb[2]) / 2), Math.round((bb[1] + bb[3]) / 2)]) }
    }
    for (const k of ['windows', 'proud', 'buried', 'loose']) total[k] += st[k]
    total.bare += bare; total.bareArea += bareArea; total.area += area
    const q = (a) => a ? a.sort((x, y) => x - y) && [0.1, 0.5, 0.9].map(f => +a[Math.floor(a.length * f)].toFixed(3)) : null
    for (const k of ['buriedDepth', 'proudGap', 'looseDist']) st[k] = q(st[k])
    if (only) console.log(t.key, JSON.stringify(st), 'buildings', [...bArea.values()].filter(v => v >= 60).length, 'bare', bare, 'mats', JSON.stringify(mats))
}
console.log('TOTAL', JSON.stringify(total), 'bare area share', (total.bareArea / total.area).toFixed(2))
console.log('largest bare', JSON.stringify(bareList.sort((a, b) => b[1] - a[1]).slice(0, 12)))
