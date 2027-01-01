import * as THREE from 'three'

export function ringEdges(rec) {
    const ring = rec.ring.slice()
    if (ring.length > 2 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) ring.pop()
    let area = 0
    for (let i = 0; i < ring.length; i++) { const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length]; area += ax * bz - bx * az }
    if (area < 0) ring.reverse()
    const edges = []
    for (let i = 0; i < ring.length; i++) {
        const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length]
        const L = Math.hypot(bx - ax, bz - az)
        if (L < 0.05) continue
        const tx = (bx - ax) / L, tz = (bz - az) / L
        edges.push({ i, a: [ax, az], b: [bx, bz], L, t: [tx, tz], n: [tz, -tx], openings: [] })
    }
    return { ring, edges }
}

export function buildInfill(rec, { materials, surfaceAt, floorH = 3.3, parapet = 0.9, layout = ringEdges(rec) }) {
    const ring = layout.ring
    const base = Math.max(...ring.map(([x, z]) => surfaceAt(x, z)))
    const top = base + Math.max(rec.h, 4)
    const wallMat = materials.world('infill_' + (rec.style || 'brick'), new THREE.Color(rec.style === 'commercial' ? '#a39b8e' : '#8c4a36'), materials.rule(rec.style === 'commercial' ? 'b2_concrete' : 'b2_brick'))
    const roofMat = materials.world('infill_roof', new THREE.Color('#4d4d50'), materials.rule('b2_roof'))
    const copeMat = materials.world('infill_cope', new THREE.Color('#b9b2a5'), materials.rule('b2_stone2'))
    const wp = [], rp = [], cp = [], win = [], winUv = [], winSize = []
    const quad = (arr, a, b, c, d) => arr.push(...a, ...b, ...c, ...a, ...c, ...d)
    const edges = layout.edges
    for (const e of edges) {
        const [ax, az] = e.a, [bx, bz] = e.b, [tx, tz] = e.t, [nx, nz] = e.n, L = e.L
        const at = (s, y) => [ax + tx * s, y, az + tz * s]
        const ops = e.openings.slice().sort((p, q) => p.s0 - q.s0)
        let cur = 0
        for (const o of ops) {
            if (o.s0 > cur) quad(wp, at(o.s0, base - 0.6), at(cur, base - 0.6), at(cur, top + parapet), at(o.s0, top + parapet))
            quad(wp, at(o.s1, base + o.h), at(o.s0, base + o.h), at(o.s0, top + parapet), at(o.s1, top + parapet))
            quad(wp, at(o.s1, base - 0.6), at(o.s0, base - 0.6), at(o.s0, base + 0.02), at(o.s1, base + 0.02))
            cur = o.s1
        }
        if (cur < L) quad(wp, at(L, base - 0.6), at(cur, base - 0.6), at(cur, top + parapet), at(L, top + parapet))
        const ix = -nx * 0.3, iz = -nz * 0.3
        quad(wp, [ax + ix, top, az + iz], [bx + ix, top, bz + iz], [bx + ix, top + parapet, bz + iz], [ax + ix, top + parapet, az + iz])
        quad(cp, [ax, top + parapet + 0.08, az], [ax + ix, top + parapet + 0.08, az + iz], [bx + ix, top + parapet + 0.08, bz + iz], [bx, top + parapet + 0.08, bz])
        quad(cp, [bx + nx * 0.04, top + parapet - 0.12, bz + nz * 0.04], [ax + nx * 0.04, top + parapet - 0.12, az + nz * 0.04], [ax + nx * 0.04, top + parapet + 0.08, az + nz * 0.04], [bx + nx * 0.04, top + parapet + 0.08, bz + nz * 0.04])
        const floors = Math.floor((top - base) / floorH)
        const count = Math.floor((L - 1.2) / 2.6)
        if (count < 1) continue
        const pad = (L - count * 2.6) / 2
        for (let f = 1; f < floors; f++) {
            for (let k = 0; k < count; k++) {
                const s = pad + k * 2.6 + 0.7, w = 1.2, h = 1.6
                const y0 = base + f * floorH + 0.85
                const o = 0.03
                const p0 = [ax + tx * (s + w) + nx * o, y0, az + tz * (s + w) + nz * o], p1 = [ax + tx * s + nx * o, y0, az + tz * s + nz * o]
                const p2 = [p1[0], y0 + h, p1[2]], p3 = [p0[0], y0 + h, p0[2]]
                win.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3)
                winUv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1)
                for (let q = 0; q < 6; q++) winSize.push(w, h)
            }
        }
    }
    const shape = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)))
    const rg = new THREE.ShapeGeometry(shape)
    rg.rotateX(-Math.PI / 2)
    rg.translate(0, top, 0)
    const group = new THREE.Group()
    const mk = (arr, mat, extra) => {
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3))
        if (extra) extra(g)
        g.computeVertexNormals()
        const m = new THREE.Mesh(g, mat)
        m.castShadow = true; m.receiveShadow = true
        group.add(m)
        return m
    }
    mk(wp, wallMat)
    mk(cp, copeMat)
    const rn = rg.attributes.normal
    if (rn && rn.getY(0) < 0) { const ix = rg.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t } rg.computeVertexNormals() }
    const roof = new THREE.Mesh(rg, roofMat)
    roof.receiveShadow = true
    group.add(roof)
    if (win.length) mk(win, materials.window(), (g) => { g.setAttribute('uv', new THREE.Float32BufferAttribute(winUv, 2)); g.setAttribute('uv1', new THREE.Float32BufferAttribute(winSize, 2)) })
    group.userData.kind = 'infill'
    return { group, edges, base, top }
}

export function frontEdge(edges, x, z, dir) {
    if (edges.edges) edges = edges.edges
    let best = null
    for (const e of edges) {
        const facing = e.n[0] * dir[0] + e.n[1] * dir[1]
        if (facing < 0.5) continue
        const dx = x - e.a[0], dz = z - e.a[1]
        const s = THREE.MathUtils.clamp(dx * e.t[0] + dz * e.t[1], 0, e.L)
        const px = e.a[0] + e.t[0] * s, pz = e.a[1] + e.t[1] * s
        const d = Math.hypot(px - x, pz - z)
        if (!best || d < best.d) best = { e, d, p: [px, pz], s }
    }
    return best
}
