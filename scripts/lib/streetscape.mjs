const LAT0 = 42.35055, LON0 = -71.10655
const M_LAT = 111132.92 - 559.82 * Math.cos(2 * LAT0 * Math.PI / 180)
const M_LON = 111412.84 * Math.cos(LAT0 * Math.PI / 180)
export const proj = (lat, lon) => [(lon - LON0) * M_LON, -(lat - LAT0) * M_LAT]

export class Mesh {
    constructor(uv = false) { this.pos = []; this.nor = []; this.uv = uv ? [] : null }
    tri(a, b, c, n, ua, ub, uc) {
        this.pos.push(...a, ...b, ...c)
        const nn = n || faceNormal(a, b, c)
        this.nor.push(...nn, ...nn, ...nn)
        if (this.uv) this.uv.push(...(ua || [0, 0]), ...(ub || [0, 0]), ...(uc || [0, 0]))
    }
    quad(a, b, c, d, n, uvs) {
        this.tri(a, b, c, n, uvs?.[0], uvs?.[1], uvs?.[2])
        this.tri(a, c, d, n, uvs?.[0], uvs?.[2], uvs?.[3])
    }
    get count() { return this.pos.length / 9 }
    toPart(kind, name, material) {
        const pos = Float32Array.from(this.pos)
        return { kind, name, material, pos, nor: Float32Array.from(this.nor), uv: this.uv ? Float32Array.from(this.uv) : null, idx: Uint32Array.from({ length: pos.length / 3 }, (_, i) => i) }
    }
}

function faceNormal(a, b, c) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz) || 1
    return [nx / l, ny / l, nz / l]
}

const UP = [0, 1, 0]

export function buildKerbs(roadOrig, roadIdx, sideIdx, terrain, { height = 0.15, width = 0.16 } = {}) {
    const m = new Mesh()
    const verge = new Mesh()
    const key = (x, z) => `${Math.round(x * 50)},${Math.round(z * 50)}`
    for (const r of roadOrig) {
        const ids = new Map(), verts = []
        const vid = new Int32Array(r.pos.length / 3)
        for (let i = 0; i < vid.length; i++) {
            const k = key(r.pos[i * 3], r.pos[i * 3 + 2])
            let id = ids.get(k)
            if (id === undefined) { id = verts.length; ids.set(k, id); verts.push([r.pos[i * 3], r.pos[i * 3 + 2]]) }
            vid[i] = id
        }
        const edges = new Map()
        for (let t = 0; t < r.idx.length; t += 3) {
            const v = [vid[r.idx[t]], vid[r.idx[t + 1]], vid[r.idx[t + 2]]]
            for (let e = 0; e < 3; e++) {
                const a = v[e], b = v[(e + 1) % 3], c = v[(e + 2) % 3]
                if (a === b) continue
                const k = a < b ? a + '_' + b : b + '_' + a
                const prev = edges.get(k)
                if (prev) prev.n++
                else edges.set(k, { a, b, c, n: 1 })
            }
        }
        for (const e of edges.values()) {
            if (e.n !== 1) continue
            const A = verts[e.a], B = verts[e.b], C = verts[e.c]
            const L = Math.hypot(B[0] - A[0], B[1] - A[1])
            if (L < 0.05) continue
            const tx = (B[0] - A[0]) / L, tz = (B[1] - A[1]) / L
            let nx = -tz, nz = tx
            if ((C[0] - A[0]) * nx + (C[1] - A[1]) * nz < 0) { nx = -nx; nz = -nz }
            const steps = Math.max(1, Math.ceil(L / 3.0))
            let prev = null
            for (let s = 0; s <= steps; s++) {
                const f = s / steps
                const x = A[0] + (B[0] - A[0]) * f, z = A[1] + (B[1] - A[1]) * f
                const ry = roadIdx.locate(x + nx * 0.06, z + nz * 0.06, terrain.sample(x, z) + 0.13)
                const across = roadIdx.locate(x - nx * 0.35, z - nz * 0.35, ry)
                let sample = null
                if (ry !== null && (across === null || across < ry - 0.5 || across > ry + 0.5)) {
                    const sy = sideIdx.locate(x - nx * (width + 0.05), z - nz * (width + 0.05), ry + height)
                    const top = sy !== null && sy > ry + 0.05 && sy < ry + 0.4 ? Math.max(sy + 0.004, ry + height) : ry + height
                    let gap = width, gy = top
                    if (sy === null) {
                        gy = ry
                        for (let d = width + 0.1; d <= 2.0; d += 0.1) {
                            const so = sideIdx.locate(x - nx * d, z - nz * d, ry + height)
                            if (so !== null) { gap = d + 0.05; gy = so; break }
                            if (roadIdx.locate(x - nx * d, z - nz * d, ry) !== null) { gap = d; gy = ry; break }
                            gap = d
                        }
                    }
                    if (sy === null || top - ry < 0.42) sample = { x, z, ry, top, gap, gy, sy: sy ?? ry }
                }
                if (sample && prev) {
                    const a0 = [prev.x, prev.ry - 0.04, prev.z], a1 = [prev.x, prev.top, prev.z]
                    const b0 = [sample.x, sample.ry - 0.04, sample.z], b1 = [sample.x, sample.top, sample.z]
                    const fn = [nx, 0, nz]
                    m.quad(a0, b0, b1, a1, fn)
                    const c1 = [prev.x - nx * width, prev.top, prev.z - nz * width], d1 = [sample.x - nx * width, sample.top, sample.z - nz * width]
                    m.quad(a1, b1, d1, c1, UP)
                    if (prev.gap > width + 0.02 || sample.gap > width + 0.02) {
                        const g0 = Math.max(prev.gap, width), g1 = Math.max(sample.gap, width)
                        const e1 = [prev.x - nx * g0, prev.gy + 0.002, prev.z - nz * g0], f1 = [sample.x - nx * g1, sample.gy + 0.002, sample.z - nz * g1]
                        verge.quad([c1[0], c1[1] - 0.004, c1[2]], [d1[0], d1[1] - 0.004, d1[2]], f1, e1)
                    }
                    const lo = Math.min(prev.sy, sample.sy) - 0.03
                    if (lo < Math.min(prev.top, sample.top) - 0.06) {
                        const c0 = [prev.x - nx * width, lo, prev.z - nz * width], d0 = [sample.x - nx * width, lo, sample.z - nz * width]
                        m.quad(d0, c0, c1, d1, [-nx, 0, -nz])
                    }
                }
                prev = sample
            }
        }
    }
    m.verge = verge
    return m
}

const ROAD_TYPES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link'])
const MAIN = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'trunk_link', 'primary_link', 'secondary_link', 'motorway', 'motorway_link'])

function polyline(way) { return way.geometry.map(g => proj(g.lat, g.lon)) }

function resample(pts, step) {
    const out = [pts[0]]
    const cum = [0]
    for (let i = 1; i < pts.length; i++) {
        const [ax, az] = pts[i - 1], [bx, bz] = pts[i]
        const L = Math.hypot(bx - ax, bz - az)
        const n = Math.max(1, Math.ceil(L / step))
        for (let k = 1; k <= n; k++) out.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n])
    }
    for (let i = 1; i < out.length; i++) cum.push(cum[i - 1] + Math.hypot(out[i][0] - out[i - 1][0], out[i][1] - out[i - 1][1]))
    return { pts: out, cum }
}

function tangents(pts) {
    return pts.map((p, i) => {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]
        const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1
        return [dx / l, dz / l]
    })
}

function hash(x) { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) }

export function buildMarkings(osm, roadIdx, { lift = 0.014, terrain } = {}) {
    let expect = null
    const loc = (x, z) => roadIdx.locate(x, z, expect === null ? terrain.sample(x, z) + 0.13 : expect)
    const white = new Mesh(), yellow = new Mesh(), manholes = new Mesh(true), drains = new Mesh(true), posts = new Mesh()
    const els = osm.elements
    const roads = els.filter(e => e.type === 'way' && e.tags && ROAD_TYPES.has(e.tags.highway) && e.geometry?.length > 1 && e.tags.area !== 'yes' && !e.tags.tunnel)
    const degree = new Map()
    for (const w of roads) for (const n of w.nodes || []) degree.set(n, (degree.get(n) || 0) + 1)
    const stats = { lines: 0, crossings: 0, bikes: 0, manholes: 0, drains: 0, posts: 0 }

    const ribbon = (mesh, line, offset, width, { dash = 0, gap = 0, trimA = 0, trimB = 0, phase = 0 } = {}) => {
        const { pts, cum } = line
        const tan = tangents(pts)
        const L = cum.at(-1)
        let prev = null
        for (let i = 0; i < pts.length; i++) {
            const s = cum[i]
            let on = s >= trimA && s <= L - trimB
            if (on && dash) on = ((s + phase) % (dash + gap)) < dash
            const [tx, tz] = tan[i]
            const nx = -tz, nz = tx
            const cx = pts[i][0] + nx * offset, cz = pts[i][1] + nz * offset
            const lx = cx + nx * width / 2, lz = cz + nz * width / 2, rx = cx - nx * width / 2, rz = cz - nz * width / 2
            const yl = loc(lx, lz), yr = loc(rx, rz)
            const cur = on && yl !== null && yr !== null && Math.abs(yl - yr) < 0.3 ? { l: [lx, yl + lift, lz], r: [rx, yr + lift, rz] } : null
            if (cur && prev) { mesh.quad(prev.r, cur.r, cur.l, prev.l, UP); stats.lines++ }
            prev = cur
        }
    }

    const rect = (mesh, cx, cz, tx, tz, len, wid, uv = false) => {
        const nx = -tz, nz = tx
        const corners = [[-len / 2, -wid / 2], [len / 2, -wid / 2], [len / 2, wid / 2], [-len / 2, wid / 2]].map(([a, b]) => [cx + tx * a + nx * b, cz + tz * a + nz * b])
        const ys = corners.map(([x, z]) => loc(x, z))
        if (ys.some(y => y === null) || Math.max(...ys) - Math.min(...ys) > 0.25) return false
        const P = corners.map(([x, z], i) => [x, ys[i] + lift, z])
        mesh.quad(P[0], P[3], P[2], P[1], UP, uv ? [[0, 0], [0, 1], [1, 1], [1, 0]] : null)
        return true
    }

    for (const w of roads) {
        const t = w.tags
        const hw = t.highway
        expect = t.bridge ? 1e4 : null
        const pts = polyline(w)
        const line = resample(pts, 1.2)
        const L = line.cum.at(-1)
        if (L < 6) continue
        const oneway = t.oneway === 'yes' || t.oneway === '1' || /motorway/.test(hw) || t.junction === 'roundabout'
        let lanes = parseInt(t.lanes) || (MAIN.has(hw) ? 2 : 1)
        if (!oneway && lanes < 2) lanes = 2
        const lw = /motorway|trunk/.test(hw) ? 3.5 : 3.2
        const total = lanes * lw
        const endDeg = (n) => (degree.get(n) || 0) > 1
        const trimA = endDeg(w.nodes?.[0]) ? 7 : 0, trimB = endDeg(w.nodes?.at(-1)) ? 7 : 0
        const main = MAIN.has(hw)
        const tan = tangents(line.pts)
        const at = (sIdx) => line.cum.findIndex(c => c >= sIdx)
        if (oneway) {
            for (let k = 1; k < lanes; k++) ribbon(white, line, -total / 2 + k * lw, 0.11, { dash: 3, gap: 9, trimA, trimB })
            if (main && lanes >= 2) ribbon(yellow, line, -total / 2 + 0.25, 0.11, { trimA, trimB })
            const bikeR = t['cycleway:right'] === 'lane' || t['cycleway:both'] === 'lane'
            const bikeL = t['cycleway:left'] === 'lane' || t['cycleway:both'] === 'lane'
            if (main && !bikeR) ribbon(white, line, total / 2 - 0.2, 0.11, { trimA, trimB })
            for (const [on, sgn, side] of [[bikeR, 1, 'right'], [bikeL, -1, 'left']]) {
                if (!on) continue
                const edge = sgn * total / 2
                ribbon(white, line, edge, 0.15, { trimA, trimB })
                const buffered = t[`cycleway:${side}:buffer`] === 'yes'
                const laneC = edge + sgn * (buffered ? 1.55 : 0.85)
                if (buffered) {
                    ribbon(white, line, edge + sgn * 0.7, 0.12, { trimA, trimB })
                    for (let s = trimA + 4; s < L - trimB - 2; s += 6) {
                        const i = at(s)
                        const [tx, tz] = tan[i]
                        const nx = -tz, nz = tx
                        const cx = line.pts[i][0] + nx * (edge + sgn * 0.35), cz = line.pts[i][1] + nz * (edge + sgn * 0.35)
                        const a = Math.atan2(tz, tx) + sgn * 0.7
                        rect(white, cx, cz, Math.cos(a), Math.sin(a), 0.9, 0.12)
                        if (t[`cycleway:${side}:separation`] === 'flex_post' && ((s - trimA) % 12) < 6) {
                            const y = loc(cx, cz)
                            if (y !== null) { cylinder(posts, cx, y, cz, 0.055, 0.9, 8); stats.posts++ }
                        }
                    }
                }
                for (let s = trimA + 10; s < L - trimB - 6; s += 55) {
                    const i = at(s)
                    const [tx, tz] = tan[i]
                    const nx = -tz, nz = tx
                    if (bikeSymbol(white, line.pts[i][0] + nx * laneC, line.pts[i][1] + nz * laneC, tx, tz, { locate: loc }, lift)) stats.bikes++
                }
            }
        } else if (main || lanes > 2) {
            ribbon(yellow, line, 0.11, 0.1, { trimA, trimB })
            ribbon(yellow, line, -0.11, 0.1, { trimA, trimB })
            const per = Math.floor(lanes / 2)
            for (let k = 1; k < per; k++) {
                ribbon(white, line, 0.11 + k * lw, 0.11, { dash: 3, gap: 9, trimA, trimB })
                ribbon(white, line, -0.11 - k * lw, 0.11, { dash: 3, gap: 9, trimA, trimB })
            }
        }
        if (main || hw === 'residential') {
            for (let s = 20 + hash(w.id) * 30; s < L - 8; s += 38 + hash(w.id + s) * 30) {
                const i = at(s)
                const [tx, tz] = tan[i]
                const nx = -tz, nz = tx
                const off = (hash(w.id * 3 + s) - 0.5) * total * 0.6
                if (disc(manholes, line.pts[i][0] + nx * off, line.pts[i][1] + nz * off, 0.34, { locate: loc }, lift + 0.002)) stats.manholes++
            }
            const sides = oneway ? [1] : [-1, 1]
            for (const sgn of sides) {
                for (let s = 12 + hash(w.id * 7) * 20; s < L - 6; s += 42 + hash(w.id + s * 3) * 10) {
                    const i = at(s)
                    const [tx, tz] = tan[i]
                    const nx = -tz * sgn, nz = tx * sgn
                    let placed = false
                    for (let off = total / 2 + 3; off > total / 2 - 1.5 && !placed; off -= 0.25) {
                        const cx = line.pts[i][0] + nx * off, cz = line.pts[i][1] + nz * off
                        if (loc(cx, cz) !== null && loc(cx + nx * 0.4, cz + nz * 0.4) === null)
                            placed = rect(drains, cx - nx * 0.3, cz - nz * 0.3, tx, tz, 0.9, 0.42, true)
                    }
                    if (placed) stats.drains++
                }
            }
        }
    }

    expect = null
    const crossings = els.filter(e => e.type === 'way' && e.tags && (e.tags.footway === 'crossing' || (e.tags.highway === 'footway' && e.tags.crossing)) && e.geometry?.length > 1)
    for (const w of crossings) {
        if (w.tags['crossing:markings'] === 'no' || w.tags.crossing === 'unmarked') continue
        const line = resample(polyline(w), 0.3)
        const tan = tangents(line.pts)
        const L = line.cum.at(-1)
        let any = false
        for (let s = 0.3; s < L; s += 1.2) {
            const i = line.cum.findIndex(c => c >= s)
            const [tx, tz] = tan[i]
            if (rect(white, line.pts[i][0], line.pts[i][1], tx, tz, 0.6, 3.0)) any = true
        }
        if (any) stats.crossings++
    }
    return { white, yellow, manholes, drains, posts, stats }
}

function cylinder(m, x, y, z, r, h, seg) {
    for (let i = 0; i < seg; i++) {
        const a = i / seg * Math.PI * 2, b = (i + 1) / seg * Math.PI * 2
        const p0 = [x + Math.cos(a) * r, y - 0.05, z + Math.sin(a) * r], p1 = [x + Math.cos(b) * r, y - 0.05, z + Math.sin(b) * r]
        const q0 = [p0[0], y + h, p0[2]], q1 = [p1[0], y + h, p1[2]]
        const n = [Math.cos((a + b) / 2), 0, Math.sin((a + b) / 2)]
        m.quad(p0, q0, q1, p1, n)
        m.tri([x, y + h, z], q1, q0, UP)
    }
}

function disc(m, cx, cz, r, idx, lift) {
    const seg = 18
    const yc = idx.locate(cx, cz)
    if (yc === null) return false
    const ring = []
    for (let i = 0; i < seg; i++) {
        const a = i / seg * Math.PI * 2
        const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r
        const y = idx.locate(x, z)
        if (y === null || Math.abs(y - yc) > 0.1) return false
        ring.push([x, y + lift, z, Math.cos(a) * 0.5 + 0.5, Math.sin(a) * 0.5 + 0.5])
    }
    for (let i = 0; i < seg; i++) {
        const a = ring[i], b = ring[(i + 1) % seg]
        m.tri([cx, yc + lift, cz], [b[0], b[1], b[2]], [a[0], a[1], a[2]], UP, [0.5, 0.5], [b[3], b[4]], [a[3], a[4]])
    }
    return true
}

function bikeSymbol(m, cx, cz, tx, tz, idx, lift) {
    const y = idx.locate(cx, cz)
    if (y === null) return false
    const nx = -tz, nz = tx
    const P = (a, b) => [cx + tx * a + nx * b, y + lift, cz + tz * a + nz * b]
    const ringAt = (a0, r) => {
        const seg = 14
        for (let i = 0; i < seg; i++) {
            const u = i / seg * Math.PI * 2, v = (i + 1) / seg * Math.PI * 2
            const o0 = P(a0 + Math.cos(u) * r, Math.sin(u) * r), o1 = P(a0 + Math.cos(v) * r, Math.sin(v) * r)
            const i0 = P(a0 + Math.cos(u) * (r - 0.07), Math.sin(u) * (r - 0.07)), i1 = P(a0 + Math.cos(v) * (r - 0.07), Math.sin(v) * (r - 0.07))
            m.quad(i0, o0, o1, i1, UP)
        }
    }
    ringAt(-0.55, 0.32)
    ringAt(0.55, 0.32)
    const bar = (a0, b0, a1, b1, w = 0.07) => {
        const dx = a1 - a0, db = b1 - b0, l = Math.hypot(dx, db) || 1
        const pa = -db / l * w / 2, pb = dx / l * w / 2
        m.quad(P(a0 - pa, b0 - pb), P(a0 + pa, b0 + pb), P(a1 + pa, b1 + pb), P(a1 - pa, b1 - pb), UP)
    }
    bar(-0.55, 0, -0.05, 0.02)
    bar(-0.05, 0.02, 0.35, 0.36)
    bar(-0.55, 0, -0.2, 0.36)
    bar(-0.2, 0.36, 0.35, 0.36)
    bar(0.35, 0.36, 0.55, 0)
    bar(-0.27, 0.36, -0.12, 0.5)
    bar(0.3, 0.36, 0.38, 0.52)
    return true
}

export function buildSkirts(orig, surfaceOf, outside) {
    const out = new Map()
    const key = (x, z) => `${Math.round(x * 50)},${Math.round(z * 50)}`
    for (const r of orig) {
        const idx = surfaceOf(r.material)
        if (!idx) continue
        let m = out.get(r.material)
        if (!m) out.set(r.material, m = new Mesh())
        const ids = new Map(), verts = []
        const vid = new Int32Array(r.pos.length / 3)
        for (let i = 0; i < vid.length; i++) {
            const k = key(r.pos[i * 3], r.pos[i * 3 + 2])
            let id = ids.get(k)
            if (id === undefined) { id = verts.length; ids.set(k, id); verts.push([r.pos[i * 3], r.pos[i * 3 + 2]]) }
            vid[i] = id
        }
        const edges = new Map()
        for (let t = 0; t < r.idx.length; t += 3) {
            const v = [vid[r.idx[t]], vid[r.idx[t + 1]], vid[r.idx[t + 2]]]
            for (let e = 0; e < 3; e++) {
                const a = v[e], b = v[(e + 1) % 3], c = v[(e + 2) % 3]
                if (a === b) continue
                const k = a < b ? a + '_' + b : b + '_' + a
                const prev = edges.get(k)
                if (prev) prev.n++
                else edges.set(k, { a, b, c, n: 1 })
            }
        }
        for (const e of edges.values()) {
            if (e.n !== 1) continue
            const A = verts[e.a], B = verts[e.b], C = verts[e.c]
            const L = Math.hypot(B[0] - A[0], B[1] - A[1])
            if (L < 0.05) continue
            const tx = (B[0] - A[0]) / L, tz = (B[1] - A[1]) / L
            let nx = -tz, nz = tx
            if ((C[0] - A[0]) * nx + (C[1] - A[1]) * nz < 0) { nx = -nx; nz = -nz }
            const steps = Math.max(1, Math.ceil(L / 2.0))
            let prev = null
            for (let s = 0; s <= steps; s++) {
                const f = s / steps
                const x = A[0] + (B[0] - A[0]) * f, z = A[1] + (B[1] - A[1]) * f
                const y = idx.locate(x + nx * 0.03, z + nz * 0.03, r.expect(x, z))
                let cur = null
                if (y !== null) {
                    const yo = outside(x - nx * 0.12, z - nz * 0.12, y)
                    if (y - yo > 0.04) cur = [x, y, z, yo - 0.04]
                }
                if (cur && prev) m.quad([prev[0], prev[3], prev[2]], [prev[0], prev[1], prev[2]], [cur[0], cur[1], cur[2]], [cur[0], cur[3], cur[2]], [-nx, 0, -nz])
                prev = cur
            }
        }
    }
    return out
}
