import * as THREE from 'three'

export const CAMPUS = [
    [-1480, -60], [-1480, -380], [-900, -400], [-600, -270], [-390, -150], [-372, -150], [-376, -345], [-322, -345], [-328, -140],
    [-100, -120], [200, -85], [500, -45], [800, 15], [905, 110], [905, 430], [590, 430], [555, 250], [300, 195], [0, 165],
    [-400, 115], [-800, 75], [-1100, 20],
]

export class Boundary {
    constructor(ring = CAMPUS, margin = 18) {
        this.ring = ring
        this.margin = margin
        this.n = new THREE.Vector2()
        this.near = new THREE.Vector2()
    }

    inside(x, z) {
        let c = false
        const r = this.ring
        for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
            const [xi, zi] = r[i], [xj, zj] = r[j]
            if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c
        }
        return c
    }

    signed(x, z) {
        let best = Infinity
        const r = this.ring
        for (let i = 0; i < r.length; i++) {
            const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length]
            const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2))
            const px = ax + dx * t, pz = az + dz * t, d = Math.hypot(x - px, z - pz)
            if (d < best) { best = d; this.near.set(px, pz) }
        }
        const s = this.inside(x, z) ? 1 : -1
        this.n.set(this.near.x - x, this.near.y - z)
        if (this.n.lengthSq() > 1e-8) this.n.normalize().multiplyScalar(-s)
        return best * s
    }

    constrainPlayer(pos, vel, dt) {
        const d = this.signed(pos.x, pos.z)
        if (d > this.margin) return d
        const nx = this.n.x, nz = this.n.y
        const out = vel.x * nx + vel.z * nz
        if (out > 0) {
            const keep = THREE.MathUtils.clamp(d / this.margin, 0, 1) ** 2
            vel.x -= nx * out * (1 - keep)
            vel.z -= nz * out * (1 - keep)
        }
        if (d < 0) {
            const k = Math.min(1, dt * 6)
            pos.x -= nx * d * k
            pos.z -= nz * d * k
        }
        return d
    }

    pullTarget(target, camera, dt) {
        const d = this.signed(target.x, target.z)
        if (d >= 0) return
        const k = Math.min(1, dt * 4)
        const dx = -this.n.x * d * k, dz = -this.n.y * d * k
        target.x += dx; target.z += dz
        camera.position.x += dx; camera.position.z += dz
    }

    clamp(x, z) {
        const d = this.signed(x, z)
        if (d >= 0) return [x, z]
        return [this.near.x - this.n.x * 3, this.near.y - this.n.y * 3]
    }
}
