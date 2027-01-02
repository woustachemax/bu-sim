import * as THREE from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import { GenerateMeshBVHWorker } from 'three-mesh-bvh/worker'

const SKIP = new Set(['trees', 'water', 'label', 'markings', 'foliage'])

export class CollisionWorld {
    constructor(streamer, { radius = 420 } = {}) {
        this.streamer = streamer
        this.radius = radius
        this.entries = new Map()
        this.statics = []
        this.queue = []
        this.busy = false
        this.worker = null
        try { this.worker = new GenerateMeshBVHWorker() } catch { this.worker = null }
        this._ray = new THREE.Ray()
        this._box = new THREE.Box3()
    }

    get list() { return [...this.entries.values()].filter(e => e.bvh).concat(this.statics) }

    addStatic(root) {
        const geo = this._merge(root, true)
        if (!geo) return
        const bvh = new MeshBVH(geo, { maxLeafSize: 12 })
        geo.boundsTree = bvh
        this.statics.push({ bvh, geometry: geo, static: true })
    }

    update(focus) {
        for (const t of this.streamer.tiles) {
            const loaded = t.state === 'loaded' && t.root && !t.always
            const near = loaded && this.streamer._dist(t, focus) < this.radius
            const e = this.entries.get(t)
            if (near && (!e || e.root !== t.root)) {
                if (e) this._drop(t)
                const entry = { tile: t, root: t.root, bvh: null, geometry: null, dist: this.streamer._dist(t, focus) }
                this.entries.set(t, entry)
                this.queue.push(entry)
            } else if (!near && e && this.streamer._dist(t, focus) > this.radius + 120) this._drop(t)
            else if (e && !loaded) this._drop(t)
        }
        this.queue.sort((a, b) => a.tile.center.distanceToSquared(focus) - b.tile.center.distanceToSquared(focus))
        this._pump()
    }

    ready(p, r = 40) {
        for (const e of this.entries.values()) {
            const b = e.tile.bounds
            if (p.x > b[0] - r && p.x < b[3] + r && p.z > b[2] - r && p.z < b[5] + r && !e.bvh) return false
        }
        for (const t of this.streamer.tiles) {
            if (t.always) continue
            const b = t.bounds
            if (p.x > b[0] && p.x < b[3] && p.z > b[2] && p.z < b[5] && !this.entries.get(t)?.bvh) return false
        }
        return true
    }

    async buildNow(focus) {
        this.update(focus)
        while (this.queue.length || this.busy) await new Promise(r => setTimeout(r, 30))
    }

    _drop(t) {
        const e = this.entries.get(t)
        if (!e) return
        e.dead = true
        e.geometry?.dispose()
        this.entries.delete(t)
        const qi = this.queue.indexOf(e)
        if (qi >= 0) this.queue.splice(qi, 1)
    }

    async _pump() {
        if (this.busy || !this.queue.length) return
        this.busy = true
        const e = this.queue.shift()
        try {
            const geo = await this._mergeAsync(e.root)
            if (!e.dead && geo) {
                let bvh
                if (this.worker) {
                    try { bvh = await this.worker.generate(geo, { maxLeafSize: 12 }) } catch { bvh = null }
                }
                if (!bvh) bvh = new MeshBVH(geo, { maxLeafSize: 12 })
                if (!e.dead) { e.geometry = geo; e.bvh = bvh; geo.boundsTree = bvh }
                else geo.dispose()
            }
        } catch (err) { console.error('collision build failed', err) }
        this.busy = false
        if (this.queue.length) setTimeout(() => this._pump(), 0)
    }

    async _mergeAsync(root) {
        root.updateMatrixWorld(true)
        const meshes = []
        let count = 0
        root.traverse((o) => {
            if (!o.isMesh || o.isInstancedMesh) return
            const kind = o.userData.kind || o.parent?.userData?.kind
            if (SKIP.has(kind) || o.userData.noCollide || o.material?.transparent) return
            const g = o.geometry
            count += g.index ? g.index.count : g.attributes.position.count
            meshes.push(o)
        })
        if (!count) return null
        const out = new Float32Array(count * 3)
        const v = new THREE.Vector3()
        let k = 0, t0 = performance.now()
        const ranges = []
        for (const o of meshes) {
            const g = o.geometry, pos = g.attributes.position, idx = g.index
            const n = idx ? idx.count : pos.count
            ranges.push(this._meta(o, k / 9, n / 3))
            for (let i = 0; i < n; i++) {
                v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(o.matrixWorld)
                out[k++] = v.x; out[k++] = v.y; out[k++] = v.z
                if ((i & 4095) === 0 && performance.now() - t0 > 4) { await new Promise(r => setTimeout(r, 0)); t0 = performance.now() }
            }
        }
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.BufferAttribute(out, 3))
        const index = new Uint32Array(count)
        for (let i = 0; i < count; i++) index[i] = i
        geo.setIndex(new THREE.BufferAttribute(index, 1))
        geo.computeBoundingBox()
        geo.userData.ranges = ranges
        return geo
    }

    _meta(o, start, count) {
        const kind = o.userData.kind || o.parent?.userData?.kind || ''
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
        const b = this._box.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld)
        const small = Math.max(b.max.x - b.min.x, b.max.z - b.min.z) < 1.6
        return { start, end: start + count, name: o.name, parent: o.parent?.name || '', kind, mat: o.material?.name || '', small }
    }

    describe(hit) {
        const r = hit?.entry?.geometry?.userData?.ranges
        if (!r) return null
        const idx = hit.entry.geometry.index
        const f = idx ? Math.floor(idx.array[hit.faceIndex * 3] / 3) : hit.faceIndex
        let lo = 0, hi = r.length - 1
        while (lo < hi) { const m = (lo + hi + 1) >> 1; if (r[m].start <= f) lo = m; else hi = m - 1 }
        return r[lo]
    }

    _merge(root, all = false) {
        root.updateMatrixWorld(true)
        const meshes = []
        let count = 0
        root.traverse((o) => {
            if (!o.isMesh || o.isInstancedMesh) return
            const kind = o.userData.kind || o.parent?.userData?.kind
            if ((!all && SKIP.has(kind)) || o.userData.noCollide || o.material?.transparent) return
            const pos = o.geometry.attributes.position
            const n = o.geometry.index ? o.geometry.index.count : pos.count
            meshes.push(o)
            count += n
        })
        if (!count) return null
        const out = new Float32Array(count * 3)
        const v = new THREE.Vector3()
        let k = 0
        const ranges = []
        for (const o of meshes) {
            const g = o.geometry, pos = g.attributes.position, idx = g.index
            const n = idx ? idx.count : pos.count
            ranges.push(this._meta(o, k / 9, n / 3))
            for (let i = 0; i < n; i++) {
                const vi = idx ? idx.getX(i) : i
                v.fromBufferAttribute(pos, vi).applyMatrix4(o.matrixWorld)
                out[k++] = v.x; out[k++] = v.y; out[k++] = v.z
            }
        }
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.BufferAttribute(out, 3))
        const index = new Uint32Array(count)
        for (let i = 0; i < count; i++) index[i] = i
        geo.setIndex(new THREE.BufferAttribute(index, 1))
        geo.computeBoundingBox()
        geo.userData.ranges = ranges
        return geo
    }

    raycast(origin, dir, far = Infinity) {
        this._ray.origin.copy(origin)
        this._ray.direction.copy(dir)
        let best = null
        for (const e of this._all()) {
            if (!e.bvh) continue
            const hit = e.bvh.raycastFirst(this._ray, THREE.DoubleSide, 0, far)
            if (hit && hit.distance <= far && (!best || hit.distance < best.distance)) { best = hit; best.entry = e }
        }
        return best
    }

    raycastSolid(origin, dir, far, skip) {
        this._ray.origin.copy(origin)
        this._ray.direction.copy(dir)
        let best = null
        for (const e of this._all()) {
            if (!e.bvh) continue
            const hits = e.bvh.raycast(this._ray, THREE.DoubleSide, 0, far)
            if (!hits.length) continue
            hits.sort((a, b) => a.distance - b.distance)
            for (const h of hits) {
                if (best && h.distance >= best.distance) break
                h.entry = e
                if (skip(this.describe(h))) continue
                best = h
                break
            }
        }
        return best
    }

    groundHeight(x, z, fromY, maxDrop = 50) {
        const hit = this.raycast(new THREE.Vector3(x, fromY, z), new THREE.Vector3(0, -1, 0), maxDrop)
        return hit ? { y: hit.point.y, normal: hit.face?.normal } : null
    }

    *_all() { yield* this.entries.values(); yield* this.statics }

    forEachNear(box, fn) {
        for (const e of this._all()) {
            if (!e.bvh || !e.geometry.boundingBox.intersectsBox(box)) continue
            fn(e.bvh)
        }
    }
}
