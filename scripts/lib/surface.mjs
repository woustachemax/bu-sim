export class SurfaceIndex {
    constructor(cell = 4) {
        this.cell = cell
        this.map = new Map()
        this.tris = []
    }

    addPart(P, I) {
        for (let t = 0; t < I.length; t += 3) {
            const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3
            const tri = [P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]]
            const area = (tri[3] - tri[0]) * (tri[8] - tri[2]) - (tri[6] - tri[0]) * (tri[5] - tri[2])
            if (Math.abs(area) < 1e-8) continue
            const id = this.tris.length
            this.tris.push(tri)
            const x0 = Math.floor(Math.min(tri[0], tri[3], tri[6]) / this.cell), x1 = Math.floor(Math.max(tri[0], tri[3], tri[6]) / this.cell)
            const z0 = Math.floor(Math.min(tri[2], tri[5], tri[8]) / this.cell), z1 = Math.floor(Math.max(tri[2], tri[5], tri[8]) / this.cell)
            for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
                const k = x * 1048576 + z
                let l = this.map.get(k)
                if (!l) this.map.set(k, l = [])
                l.push(id)
            }
        }
    }

    locate(x, z, near = null) {
        const l = this.map.get(Math.floor(x / this.cell) * 1048576 + Math.floor(z / this.cell))
        if (!l) return null
        let best = null
        for (const id of l) {
            const t = this.tris[id]
            const d = (t[5] - t[8]) * (t[0] - t[6]) + (t[6] - t[3]) * (t[2] - t[8])
            const u = ((t[5] - t[8]) * (x - t[6]) + (t[6] - t[3]) * (z - t[8])) / d
            const v = ((t[8] - t[2]) * (x - t[6]) + (t[0] - t[6]) * (z - t[8])) / d
            const w = 1 - u - v
            if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue
            const y = u * t[1] + v * t[4] + w * t[7]
            if (best === null || (near === null ? y > best : Math.abs(y - near) < Math.abs(best - near))) best = y
        }
        return best
    }
}
