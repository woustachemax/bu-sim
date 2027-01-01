// Terrain grid shared by the district build and the checks.
// Heights are metres above Marsh Plaza grade (NAVD88 4.49 m). Grid nodes at x0 + i*res, z0 + k*res.
// sample() uses the SAME triangulation as meshFor(), so anything draped with sample() sits exactly on the rendered mesh.
import fs from 'node:fs'

export class Terrain {
    constructor({ x0, z0, res, nx, nz, data }) {
        Object.assign(this, { x0, z0, res, nx, nz, data })
        let mn = Infinity, mx = -Infinity
        for (const v of data) { if (v < mn) mn = v; if (v > mx) mx = v }
        this.min = mn; this.max = mx
        this.bounds = [x0, z0, x0 + (nx - 1) * res, z0 + (nz - 1) * res]
    }
    static load(prefix) {
        const m = JSON.parse(fs.readFileSync(prefix + '.json', 'utf8'))
        const buf = fs.readFileSync(prefix + '.bin')
        const data = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4).slice()
        return new Terrain({ ...m, data })
    }
    save(prefix) {
        fs.writeFileSync(prefix + '.bin', Buffer.from(this.data.buffer, this.data.byteOffset, this.data.byteLength))
        fs.writeFileSync(prefix + '.json', JSON.stringify({ x0: this.x0, z0: this.z0, res: this.res, nx: this.nx, nz: this.nz, min: this.min, max: this.max,
            triangulation: 'cell (i,k): triangles (00,11,10) and (00,01,11)', datum: 'metres above Marsh Plaza grade = NAVD88 4.49 m' }))
    }
    inside(x, z) { const b = this.bounds; return x >= b[0] && x <= b[2] && z >= b[1] && z <= b[3] }
    at(i, k) {
        i = Math.max(0, Math.min(this.nx - 1, i)); k = Math.max(0, Math.min(this.nz - 1, k))
        return this.data[k * this.nx + i]
    }
    /** Height on the triangulated surface (clamped at the edges). */
    sample(x, z) {
        const fx0 = (x - this.x0) / this.res, fz0 = (z - this.z0) / this.res
        const i = Math.max(0, Math.min(this.nx - 2, Math.floor(fx0))), k = Math.max(0, Math.min(this.nz - 2, Math.floor(fz0)))
        const fx = Math.max(0, Math.min(1, fx0 - i)), fz = Math.max(0, Math.min(1, fz0 - k))
        const v00 = this.at(i, k), v10 = this.at(i + 1, k), v01 = this.at(i, k + 1), v11 = this.at(i + 1, k + 1)
        return fx >= fz ? v00 + fx * (v10 - v00) + fz * (v11 - v10) : v00 + fz * (v01 - v00) + fx * (v11 - v01)
    }
    /** Bilinear (used only to resample the raw 2 m DTM). */
    bilinear(x, z) {
        const fx0 = (x - this.x0) / this.res, fz0 = (z - this.z0) / this.res
        const i = Math.max(0, Math.min(this.nx - 2, Math.floor(fx0))), k = Math.max(0, Math.min(this.nz - 2, Math.floor(fz0)))
        const fx = Math.max(0, Math.min(1, fx0 - i)), fz = Math.max(0, Math.min(1, fz0 - k))
        return (this.at(i, k) * (1 - fx) + this.at(i + 1, k) * fx) * (1 - fz) + (this.at(i, k + 1) * (1 - fx) + this.at(i + 1, k + 1) * fx) * fz
    }
    meshFor(x0, z0, x1, z1, lower = 0, lift = null) {
        const i0 = Math.max(0, Math.floor((x0 - this.x0) / this.res)), i1 = Math.min(this.nx - 1, Math.ceil((x1 - this.x0) / this.res))
        const k0 = Math.max(0, Math.floor((z0 - this.z0) / this.res)), k1 = Math.min(this.nz - 1, Math.ceil((z1 - this.z0) / this.res))
        return this._mesh(i0, i1, k0, k1, 1, lower, lift)
    }
    coarseMesh(step, lower = 1.5) {
        return this._mesh(0, this.nx - 1, 0, this.nz - 1, Math.max(1, Math.round(step / this.res)), lower)
    }
    _mesh(i0, i1, k0, k1, s, lower, lift = null) {
        const is = [], ks = []
        for (let i = i0; i <= i1; i += s) is.push(i); if (is.at(-1) !== i1) is.push(i1)
        for (let k = k0; k <= k1; k += s) ks.push(k); if (ks.at(-1) !== k1) ks.push(k1)
        const W = is.length, H = ks.length
        if (W < 2 || H < 2) return null
        const pos = new Float32Array(W * H * 3), nor = new Float32Array(W * H * 3)
        for (let b = 0; b < H; b++) for (let a = 0; a < W; a++) {
            const i = is[a], k = ks[b], o = (b * W + a) * 3
            pos[o] = this.x0 + i * this.res; pos[o + 1] = this.at(i, k) - lower + (lift ? lift[Math.min(this.nz - 1, Math.max(0, k)) * this.nx + Math.min(this.nx - 1, Math.max(0, i))] : 0); pos[o + 2] = this.z0 + k * this.res
            const dx = (this.at(i + 1, k) - this.at(i - 1, k)) / (2 * this.res), dz = (this.at(i, k + 1) - this.at(i, k - 1)) / (2 * this.res)
            const l = Math.hypot(dx, 1, dz)
            nor[o] = -dx / l; nor[o + 1] = 1 / l; nor[o + 2] = -dz / l
        }
        const idx = new Uint32Array((W - 1) * (H - 1) * 6)
        let t = 0
        for (let b = 0; b < H - 1; b++) for (let a = 0; a < W - 1; a++) {
            const v00 = b * W + a, v10 = v00 + 1, v01 = v00 + W, v11 = v01 + 1
            idx.set([v00, v11, v10, v00, v01, v11], t); t += 6
        }
        return { pos, nor, idx }
    }
}

/** Resample the raw DTM to `res`, flatten hero pads and apply door fixes. */
export function gradeTerrain(raw, { pads = [], fixes = [], water = null, res = 4, falloff = 8 }) {
    const nx = Math.floor(((raw.nx - 1) * raw.res) / res) + 1, nz = Math.floor(((raw.nz - 1) * raw.res) / res) + 1
    const data = new Float32Array(nx * nz)
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) data[k * nx + i] = raw.bilinear(raw.x0 + i * res, raw.z0 + k * res)
    const smooth = (t) => t * t * (3 - 2 * t)
    // river/pond beds: lidar has few returns on open water, so force the bed below the water surface
    if (water) {
        for (const tri of water.tris) {
            const xs = [tri[0], tri[2], tri[4]], zs = [tri[1], tri[3], tri[5]]
            const ia = Math.max(0, Math.floor((Math.min(...xs) - raw.x0) / res)), ib = Math.min(nx - 1, Math.ceil((Math.max(...xs) - raw.x0) / res))
            const ka = Math.max(0, Math.floor((Math.min(...zs) - raw.z0) / res)), kb = Math.min(nz - 1, Math.ceil((Math.max(...zs) - raw.z0) / res))
            for (let k = ka; k <= kb; k++) for (let i = ia; i <= ib; i++) {
                const x = raw.x0 + i * res, z = raw.z0 + k * res
                if (inTri(x, z, tri) && polyDistanceTri(x, z, tri) > 0) data[k * nx + i] = Math.min(data[k * nx + i], water.level - 1.0)
            }
        }
    }
    for (const pad of pads) {
        if (!pad.hull || pad.hull.length < 3) continue
        const xs = pad.hull.map(p => p[0]), zs = pad.hull.map(p => p[1])
        const R = falloff + 1
        const ia = Math.max(0, Math.floor((Math.min(...xs) - R - raw.x0) / res)), ib = Math.min(nx - 1, Math.ceil((Math.max(...xs) + R - raw.x0) / res))
        const ka = Math.max(0, Math.floor((Math.min(...zs) - R - raw.z0) / res)), kb = Math.min(nz - 1, Math.ceil((Math.max(...zs) + R - raw.z0) / res))
        for (let k = ka; k <= kb; k++) for (let i = ia; i <= ib; i++) {
            const x = raw.x0 + i * res, z = raw.z0 + k * res
            const d = polyDistance(x, z, pad.hull)
            const o = k * nx + i
            if (d <= 1) data[o] = pad.level
            else if (d < 1 + falloff) data[o] = pad.level + (data[o] - pad.level) * smooth((d - 1) / falloff)
        }
    }
    for (const f of fixes) {
        const R = f.r + 3
        const ia = Math.max(0, Math.floor((f.x - R - raw.x0) / res)), ib = Math.min(nx - 1, Math.ceil((f.x + R - raw.x0) / res))
        const ka = Math.max(0, Math.floor((f.z - R - raw.z0) / res)), kb = Math.min(nz - 1, Math.ceil((f.z + R - raw.z0) / res))
        for (let k = ka; k <= kb; k++) for (let i = ia; i <= ib; i++) {
            const d = Math.hypot(raw.x0 + i * res - f.x, raw.z0 + k * res - f.z)
            const o = k * nx + i
            const target = f.mode === 'cut' ? Math.min(data[o], f.level) : f.mode === 'fill' ? Math.max(data[o], f.level) : f.level
            const w = d <= f.r ? 1 : d < R ? 1 - smooth((d - f.r) / 3) : 0
            data[o] = data[o] + (target - data[o]) * w
        }
    }
    return new Terrain({ x0: raw.x0, z0: raw.z0, res, nx, nz, data })
}

/** Distance from a point to a convex/concave polygon; 0 inside. */
export function polyDistance(x, z, poly) {
    let inside = false, best = Infinity
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, zi] = poly[i], [xj, zj] = poly[j]
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
        const dx = xj - xi, dz = zj - zi, L = dx * dx + dz * dz || 1
        const t = Math.max(0, Math.min(1, ((x - xi) * dx + (z - zi) * dz) / L))
        best = Math.min(best, Math.hypot(x - xi - t * dx, z - zi - t * dz))
    }
    return inside ? 0 : best
}

function inTri(x, z, t) {
    const s = (ax, az, bx, bz) => (x - bx) * (az - bz) - (ax - bx) * (z - bz)
    const d1 = s(t[0], t[1], t[2], t[3]), d2 = s(t[2], t[3], t[4], t[5]), d3 = s(t[4], t[5], t[0], t[1])
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
}
function polyDistanceTri() { return 1 }
