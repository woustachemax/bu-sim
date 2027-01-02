import * as THREE from 'three'
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh'

const CELL = 1.0

function rand(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x) }

export class Terraces {
    constructor({ scene, streamer, materials, hero = 'herocds', slab = 'DarkSlab' }) {
        Object.assign(this, { scene, streamer, materials, hero, slab })
        this.group = new THREE.Group()
        this.group.name = 'terraces'
        scene.add(this.group)
        this.built = false
        this.wait = 0
    }

    update(dt) {
        if (this.built || (this.wait -= dt) > 0) return
        this.wait = 1
        const meshes = []
        this.streamer.group.traverse(o => { if (o.isMesh && o.name.startsWith(this.hero)) meshes.push(o) })
        if (meshes.length) this.build(meshes)
    }

    _open(rc, meshes, x, y, z) {
        const o = new THREE.Vector3(x, y, z), d = new THREE.Vector3()
        let open = 0
        for (let a = 0; a < 8; a++) {
            d.set(Math.cos(a * Math.PI / 4), 0.35, Math.sin(a * Math.PI / 4)).normalize()
            rc.set(o, d)
            rc.far = 60
            rc.firstHitOnly = true
            const hit = rc.intersectObjects(meshes, false).length > 0
            rc.firstHitOnly = false
            rc.far = Infinity
            if (!hit && ++open >= 3) return true
        }
        return false
    }

    build(meshes) {
        this.built = true
        const saved = meshes.map(m => [m, m.raycast, m.geometry.boundsTree])
        for (const m of meshes) { m.geometry.boundsTree = new MeshBVH(m.geometry); m.raycast = acceleratedRaycast }
        try { this._build(meshes) } finally {
            for (const [m, r, b] of saved) { m.raycast = r; m.geometry.boundsTree = b }
        }
    }

    _build(meshes) {
        const box = new THREE.Box3()
        for (const m of meshes) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld)) }
        const top = box.max.y
        const rc = new THREE.Raycaster()
        const down = new THREE.Vector3(0, -1, 0), n = new THREE.Vector3()
        const nx = Math.ceil((box.max.x - box.min.x) / CELL), nz = Math.ceil((box.max.z - box.min.z) / CELL)
        const levels = new Map()
        for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
            const x = box.min.x + (i + 0.5) * CELL, z = box.min.z + (k + 0.5) * CELL
            rc.set(new THREE.Vector3(x, top + 5, z), down)
            let above = Infinity
            for (const h of rc.intersectObjects(meshes, false)) {
                if (!h.face) continue
                const y = h.point.y, clear = above - y
                above = y
                if (h.object.material.name !== this.slab) continue
                n.copy(h.face.normal).transformDirection(h.object.matrixWorld)
                if (n.y < 0.9 || y > top - 3 || y < 4 || clear < 3.5) continue
                if (!this._open(rc, meshes, x, y + 0.8, z)) continue
                const key = Math.round(y)
                if (!levels.has(key)) levels.set(key, new Float32Array(nx * nz).fill(NaN))
                levels.get(key)[k * nx + i] = y
            }
        }
        const cells = []
        for (const grid of levels.values()) {
            const at = (i, k) => (i < 0 || k < 0 || i >= nx || k >= nz) ? NaN : grid[k * nx + i]
            const mark = new Uint8Array(nx * nz)
            for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
                const y = at(i, k)
                if (!Number.isFinite(y)) continue
                let ok = true
                for (let dk = -1; dk <= 1 && ok; dk++) for (let di = -1; di <= 1 && ok; di++) { const v = at(i + di, k + dk); if (!(Math.abs(v - y) < 0.6)) ok = false }
                if (ok) mark[k * nx + i] = 1
            }
            cells.push({ grid, mark })
        }
        const tops = [], sides = []
        const shrubs = []
        const H = 0.5
        for (const { grid, mark } of cells) for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
            if (!mark[k * nx + i]) continue
            const y = grid[k * nx + i] + H, x0 = box.min.x + i * CELL, z0 = box.min.z + k * CELL
            tops.push(x0, y, z0, x0, y, z0 + CELL, x0 + CELL, y, z0 + CELL, x0, y, z0, x0 + CELL, y, z0 + CELL, x0 + CELL, y, z0)
            const yb = y - H
            const edge = (di, dk) => i + di < 0 || k + dk < 0 || i + di >= nx || k + dk >= nz || !mark[(k + dk) * nx + (i + di)]
            if (edge(-1, 0)) sides.push(x0, yb, z0 + CELL, x0, y, z0 + CELL, x0, y, z0, x0, yb, z0 + CELL, x0, y, z0, x0, yb, z0)
            if (edge(1, 0)) sides.push(x0 + CELL, yb, z0, x0 + CELL, y, z0, x0 + CELL, y, z0 + CELL, x0 + CELL, yb, z0, x0 + CELL, y, z0 + CELL, x0 + CELL, yb, z0 + CELL)
            if (edge(0, -1)) sides.push(x0, yb, z0, x0, y, z0, x0 + CELL, y, z0, x0, yb, z0, x0 + CELL, y, z0, x0 + CELL, yb, z0)
            if (edge(0, 1)) sides.push(x0 + CELL, yb, z0 + CELL, x0 + CELL, y, z0 + CELL, x0, y, z0 + CELL, x0 + CELL, yb, z0 + CELL, x0, y, z0 + CELL, x0, yb, z0 + CELL)
            const seed = k * 977 + i + Math.round(y) * 31
            if (rand(seed) < 0.13) shrubs.push([x0 + rand(seed + 1) * CELL, y, z0 + rand(seed + 2) * CELL, 0.35 + rand(seed + 3) * 0.55, seed])
            if (rand(seed + 9) < 0.018) shrubs.push([x0 + 0.5, y, z0 + 0.5, 1.2 + rand(seed + 4) * 0.8, seed + 5])
        }
        if (!tops.length) return
        const mk = (arr) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); g.computeVertexNormals(); return g }
        const planting = this.materials.world('cds_planting', new THREE.Color('#56733a'), { set: 'grass', mode: 0, rough: 0.97, sat: 0.95, vary: 0.35, norm: 0.8, scale: 0.6 })
        const curb = this.materials.world('cds_curb', new THREE.Color('#6d6a66'), { set: 'concrete', mode: 1, rough: 0.8, sat: 0.2, vary: 0.08 })
        const soil = new THREE.Mesh(mk(tops), planting)
        const rim = new THREE.Mesh(mk(sides), curb)
        for (const m of [soil, rim]) { m.receiveShadow = true; m.castShadow = false; this.group.add(m) }
        const blob = new THREE.IcosahedronGeometry(1, 1)
        const p = blob.attributes.position, v = new THREE.Vector3()
        for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); v.multiplyScalar(0.85 + rand(i * 3.7) * 0.3); p.setXYZ(i, v.x, v.y * 0.8 + 0.6, v.z) }
        blob.computeVertexNormals()
        const leafMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, flatShading: true })
        const inst = new THREE.InstancedMesh(blob, leafMat, shrubs.length)
        const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color()
        const greens = ['#4b6d2f', '#5d7f38', '#3f5f2a', '#6c8a3f', '#7a8f45']
        shrubs.forEach(([x, y, z, s, seed], i) => {
            q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand(seed) * 6.28)
            m4.compose(new THREE.Vector3(x, y - 0.1, z), q, new THREE.Vector3(s, s, s))
            inst.setMatrixAt(i, m4)
            inst.setColorAt(i, c.set(greens[seed % greens.length]))
        })
        inst.castShadow = true
        inst.receiveShadow = true
        inst.userData.kind = 'foliage'
        this.group.add(inst)
    }
}
