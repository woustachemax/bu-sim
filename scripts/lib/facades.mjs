const WIN_OUT = 0.1
const GEN_OUT = 0.04

const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x) }

class Builder {
    constructor() { this.pos = []; this.nor = [] }
    quad(a, b, c, d, n) {
        for (const v of [a, b, c, a, c, d]) { this.pos.push(v[0], v[1], v[2]); this.nor.push(n[0], n[1], n[2]) }
    }
    part(kind, name, material) {
        const pos = Float32Array.from(this.pos)
        return { kind, name, material, pos, nor: Float32Array.from(this.nor), uv: null, idx: Uint32Array.from({ length: pos.length / 3 }, (_, i) => i) }
    }
    get count() { return this.pos.length / 9 }
}

function components(p) {
    const n = p.pos.length / 3
    const parent = Int32Array.from({ length: n }, (_, i) => i)
    const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a] } return a }
    for (let t = 0; t < p.idx.length; t += 3) { const a = find(p.idx[t]); parent[find(p.idx[t + 1])] = a; parent[find(p.idx[t + 2])] = a }
    const tris = new Map()
    for (let t = 0; t < p.idx.length; t += 3) { const r = find(p.idx[t]); if (!tris.has(r)) tris.set(r, []); tris.get(r).push(t) }
    return [...tris.values()]
}

function triNormal(P, I, t) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2]
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz)
    return l > 1e-9 ? [nx / l, ny / l, nz / l, l / 2] : null
}

function wallFaces(solid, replaced) {
    const faces = new Map()
    for (const p of solid) {
        const P = p.pos, I = p.idx, mat = p.material.getName()
        for (let t = 0; t < I.length; t += 3) {
            const b = p.bid[I[t]]
            if (b < 0 || replaced.has(b)) continue
            const n = triNormal(P, I, t)
            if (!n || Math.abs(n[1]) > 0.08) continue
            const hl = Math.hypot(n[0], n[2]), nx = n[0] / hl, nz = n[2] / hl
            const a = I[t] * 3, d = nx * P[a] + nz * P[a + 2]
            const key = `${b}|${Math.round(Math.atan2(nz, nx) * 40)}|${Math.round(d * 5)}`
            let f = faces.get(key)
            if (!f) { f = { b, nx, nz, d, tx: -nz, tz: nx, spans: [], mats: new Map(), verts: [] }; faces.set(key, f) }
            let u0 = Infinity, u1 = -Infinity
            for (let k = 0; k < 3; k++) {
                const v = I[t + k] * 3
                const u = f.tx * P[v] + f.tz * P[v + 2]
                u0 = Math.min(u0, u); u1 = Math.max(u1, u)
                f.verts.push(u, P[v + 1])
            }
            f.spans.push([u0, u1])
            f.mats.set(mat, (f.mats.get(mat) || 0) + n[3])
        }
    }
    const out = []
    for (const f of faces.values()) {
        f.spans.sort((a, b) => a[0] - b[0])
        const merged = []
        for (const s of f.spans) { const m = merged.at(-1); if (m && s[0] <= m[1] + 0.05) m[1] = Math.max(m[1], s[1]); else merged.push([...s]) }
        const mat = [...f.mats].sort((a, b) => b[1] - a[1])[0][0]
        for (const [u0, u1] of merged) {
            let ybot = Infinity, ytop = -Infinity, yl = -Infinity, yr = -Infinity
            for (let i = 0; i < f.verts.length; i += 2) {
                const u = f.verts[i], y = f.verts[i + 1]
                if (u < u0 - 0.01 || u > u1 + 0.01) continue
                ybot = Math.min(ybot, y); ytop = Math.max(ytop, y)
                if (Math.abs(u - u0) < 0.06) yl = Math.max(yl, y)
                if (Math.abs(u - u1) < 0.06) yr = Math.max(yr, y)
            }
            const eave = Math.min(yl, yr)
            out.push({ b: f.b, nx: f.nx, nz: f.nz, d: f.d, tx: f.tx, tz: f.tz, u0, u1, ybot, ytop, eave, flat: ytop - eave < 0.1, mat, wins: [] })
        }
    }
    return out
}

function cellIndex(faces, cell = 8) {
    const grid = new Map()
    for (const [i, f] of faces.entries()) {
        const pts = [f.u0, f.u1].map(u => [f.nx * f.d + f.tx * u, f.nz * f.d + f.tz * u])
        const x0 = Math.min(pts[0][0], pts[1][0]), x1 = Math.max(pts[0][0], pts[1][0]), z0 = Math.min(pts[0][1], pts[1][1]), z1 = Math.max(pts[0][1], pts[1][1])
        for (let x = Math.floor(x0 / cell); x <= Math.floor(x1 / cell); x++) for (let z = Math.floor(z0 / cell); z <= Math.floor(z1 / cell); z++) {
            const k = x * 100000 + z
            if (!grid.has(k)) grid.set(k, [])
            grid.get(k).push(i)
        }
    }
    return (x, z) => grid.get(Math.floor(x / cell) * 100000 + Math.floor(z / cell)) || []
}

export function buildFacades({ osmParts, replaced, glass, entry, cornice, groundAt }) {
    const stats = { replacedByDoor: 0, shifted: 0, dropped: 0, faces: 0, facesWithWindows: 0, genWindows: 0, doors: 0, cornices: 0, buildingsBare: 0 }
    const solid = osmParts.filter(p => p.bid)
    const winParts = osmParts.filter(p => !p.bid && /^windows/.test(p.name))
    const faces = wallFaces(solid, replaced)
    stats.faces = faces.length
    const near = cellIndex(faces)
    const bWins = new Map()
    const drops = new Map(winParts.map(p => [p, new Uint8Array(p.pos.length / 3)]))
    for (const p of winParts) {
        const P = p.pos, drop = drops.get(p)
        for (const tris of components(p)) {
            const n = triNormal(P, p.idx, tris[0])
            if (!n) continue
            const verts = new Set()
            for (const t of tris) for (let k = 0; k < 3; k++) verts.add(p.idx[t + k])
            let cx = 0, cy = 0, cz = 0, ymin = Infinity, ymax = -Infinity
            for (const v of verts) {
                P[v * 3] += n[0] * WIN_OUT; P[v * 3 + 1] += n[1] * WIN_OUT; P[v * 3 + 2] += n[2] * WIN_OUT
                cx += P[v * 3]; cy += P[v * 3 + 1]; cz += P[v * 3 + 2]
                ymin = Math.min(ymin, P[v * 3 + 1]); ymax = Math.max(ymax, P[v * 3 + 1])
            }
            cx /= verts.size; cy /= verts.size; cz /= verts.size
            stats.shifted++
            let host = null
            for (const i of near(cx, cz)) {
                const f = faces[i]
                const off = f.nx * cx + f.nz * cz - f.d, u = f.tx * cx + f.tz * cz
                if (off > -0.05 && off < 0.35 && u > f.u0 - 0.2 && u < f.u1 + 0.2 && cy > f.ybot - 0.5 && cy < f.ytop + 0.5) { host = f; break }
            }
            if (host) {
                let umin = Infinity, umax = -Infinity
                for (const v of verts) { const u = host.tx * P[v * 3] + host.tz * P[v * 3 + 2]; umin = Math.min(umin, u); umax = Math.max(umax, u) }
                host.wins.push({ u: (umin + umax) / 2, umin, umax, ymin, ymax, drop: () => { for (const v of verts) drop[v] = 1 } })
                bWins.set(host.b, (bWins.get(host.b) || 0) + 1)
            } else { for (const v of verts) drop[v] = 1; stats.dropped++ }
        }
    }
    const W = new Builder(), D = new Builder(), C = [new Builder(), new Builder()]
    const widest = new Map()
    for (const f of faces) { const w = f.u1 - f.u0; if (w > (widest.get(f.b)?.w ?? 0)) widest.set(f.b, { f, w }) }
    const bare = new Set()
    for (const f of faces) {
        const width = f.u1 - f.u0, height = f.eave - f.ybot
        if (width < 2.2 || height < 2.6) continue
        const seed = f.b * 13.7
        const r = (k) => hash(seed + k)
        const at = (u, y, out) => [f.nx * (f.d + out) + f.tx * u, y, f.nz * (f.d + out) + f.tz * u]
        const N = [f.nx, 0, f.nz]
        const rect = (B, u0, u1, y0, y1, out) => B.quad(at(u0, y0, out), at(u0, y1, out), at(u1, y1, out), at(u1, y0, out), N)
        const ground = (u) => { const [x, , z] = at(u, 0, 1.2); return Math.max(f.ybot, groundAt(x, z)) }
        const hasWins = f.wins.length > 0
        if (hasWins) stats.facesWithWindows++
        else bare.add(f.b)
        let door = null
        const main = widest.get(f.b)?.f === f
        if (main || width > 22) {
            const dw = 1.6 + r(5) * 0.7, dh = Math.min(2.5 + r(6) * 0.4, height - 0.4)
            const spots = main ? [0.5 + (r(7) - 0.5) * 0.4] : []
            if (width > 22) for (let s = 12; s < width - 6; s += 24) spots.push(s / width)
            for (const s of spots) {
                let uc = f.u0 + width * s
                const gy = ground(uc)
                if (gy + dh > f.eave - 0.3) continue
                const low = f.wins.filter(w => w.ymin < gy + dh + 0.3 && w.ymax > gy && !w.gone).sort((a, b) => a.u - b.u)
                if (low.length) {
                    const edges = [f.u0 + 0.4, ...low.flatMap(w => [w.umin, w.umax]), f.u1 - 0.4]
                    let best = null
                    for (let i = 0; i < edges.length; i += 2) {
                        const a = edges[i], b = edges[i + 1]
                        if (b - a < dw + 0.5) continue
                        const c = clampMid(uc, a + dw / 2 + 0.25, b - dw / 2 - 0.25)
                        if (!best || Math.abs(c - uc) < Math.abs(best - uc)) best = c
                    }
                    if (best !== null && Math.abs(best - uc) < width * 0.3) uc = best
                    else {
                        const w0 = low.reduce((a, w) => (Math.abs(w.u - uc) < Math.abs(a.u - uc) ? w : a))
                        uc = w0.u
                        for (const w of low) if (w.umax > uc - dw / 2 - 0.3 && w.umin < uc + dw / 2 + 0.3) { w.drop(); w.gone = true; stats.replacedByDoor++ }
                    }
                }
                if (uc - dw / 2 < f.u0 + 0.2 || uc + dw / 2 > f.u1 - 0.2) continue
                const dy = ground(uc)
                rect(C[0], uc - dw / 2 - 0.22, uc + dw / 2 + 0.22, f.ybot, dy + dh + 0.3, 0.03)
                rect(D, uc - dw / 2, uc + dw / 2, f.ybot, dy + dh, 0.06)
                door = door || []
                door.push([uc - dw / 2 - 0.5, uc + dw / 2 + 0.5])
                stats.doors++
            }
        }
        if (f.flat) {
            const drop = 0.38 + r(9) * 0.25, out = 0.18 + r(10) * 0.14
            const B = C[r(11) < 0.55 ? 0 : 1]
            const u0 = f.u0 - out, u1 = f.u1 + out, y0 = f.eave - drop, y1 = f.eave + 0.12
            rect(B, u0, u1, y0, y1, out)
            B.quad(at(u0, y1, 0), at(u1, y1, 0), at(u1, y1, out), at(u0, y1, out), [0, 1, 0])
            B.quad(at(u0, y0, 0), at(u0, y0, out), at(u1, y0, out), at(u1, y0, 0), [0, -1, 0])
            stats.cornices++
        }
        if (hasWins) continue
        const brick = /brick/.test(f.mat), concrete = /concrete|steel|white/.test(f.mat)
        const ribbon = concrete && r(1) < 0.5
        const fh = concrete ? 3.6 + r(2) * 0.6 : 3.1 + r(2) * 0.5
        const bay = ribbon ? 2.2 + r(3) * 0.8 : brick ? 2.4 + r(3) * 0.8 : 2.7 + r(3) * 0.9
        const ww = ribbon ? bay - 0.3 : Math.min(bay - 0.9, brick ? 1.05 + r(4) * 0.3 : 1.2 + r(4) * 0.35)
        const wh = Math.min(fh - 1.2, ribbon ? 1.7 + r(8) * 0.4 : 1.5 + r(8) * 0.5)
        const nb = Math.floor((width - 0.8) / bay)
        if (nb < 1) continue
        const m0 = f.u0 + (width - nb * bay) / 2
        const top = f.eave - (f.flat ? 0.9 : 0.5)
        const base = ground((f.u0 + f.u1) / 2)
        for (let fl = 0; ; fl++) {
            const y0 = base + fl * fh + (fl === 0 ? 0.8 : 0.95), y1 = y0 + (fl === 0 ? Math.min(wh + 0.4, fh - 1.0) : wh)
            if (y1 > top) break
            for (let i = 0; i < nb; i++) {
                const uc = m0 + bay * (i + 0.5)
                if (fl === 0 && door?.some(([a, b]) => uc + ww / 2 > a && uc - ww / 2 < b)) continue
                if (fl === 0 && ground(uc) > y0 - 0.5) continue
                rect(W, uc - ww / 2, uc + ww / 2, y0, y1, GEN_OUT)
                stats.genWindows++
            }
        }
    }
    stats.buildingsBare = [...bare].filter(b => !bWins.get(b)).length
    for (const [p, drop] of drops) {
        const keep = []
        for (let t = 0; t < p.idx.length; t += 3) if (!drop[p.idx[t]]) keep.push(p.idx[t], p.idx[t + 1], p.idx[t + 2])
        p.idx = Uint32Array.from(keep)
    }
    const out = []
    if (W.count) out.push(W.part('osmb', 'windows_gen', glass))
    if (D.count) out.push(D.part('osmb', 'entries', entry))
    C.forEach((B, i) => { if (B.count) out.push(B.part('osmb', 'cornice' + i, cornice[i])) })
    return { parts: out, stats }
}

function clampMid(v, a, b) { return a > b ? (a + b) / 2 : Math.max(a, Math.min(b, v)) }
