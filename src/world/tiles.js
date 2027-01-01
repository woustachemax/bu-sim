import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

export class TileStreamer {
    constructor({ scene, renderer, waterMaterial, materials = null, loadRadius = 1100, unloadRadius = 1450, maxConcurrent = 4, detailRadius = 320 }) {
        Object.assign(this, { scene, renderer, waterMaterial, materials, loadRadius, unloadRadius, maxConcurrent, detailRadius })
        this.loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
        this.tiles = []
        this.loading = 0
        this.group = new THREE.Group()
        this.group.name = 'district'
        scene.add(this.group)
        this.pickables = new Set()
        this.aniso = renderer.capabilities.getMaxAnisotropy()
        this.onChange = null
    }

    async init(url = '/tiles/manifest.json') {
        this.manifest = await (await fetch(url)).json()
        this.tiles = this.manifest.tiles.map(t => ({
            ...t, state: 'idle', root: null,
            center: new THREE.Vector3((t.bounds[0] + t.bounds[3]) / 2, 0, (t.bounds[2] + t.bounds[5]) / 2),
            half: Math.max(t.bounds[3] - t.bounds[0], t.bounds[5] - t.bounds[2]) / 2,
        }))
        return this.manifest
    }

    /** Load everything within `radius` of `focus` now (used before the first frame and for screenshots). */
    async preload(focus, radius = this.loadRadius) {
        const want = this.tiles.filter(t => t.always || this._dist(t, focus) < radius)
        await Promise.all(want.map(t => this._load(t)))
    }

    get loadedCount() { return this.tiles.filter(t => t.state === 'loaded').length }
    get pending() { return this.loading + this.tiles.filter(t => t.state === 'queued').length }

    _dist(t, p) {
        // distance from point to the tile's square footprint
        const dx = Math.max(0, Math.abs(p.x - t.center.x) - t.half), dz = Math.max(0, Math.abs(p.z - t.center.z) - t.half)
        return Math.hypot(dx, dz)
    }

    update(focus, viewer = focus) {
        if (!this.tiles.length) return
        const cand = []
        for (const t of this.tiles) {
            if (t.details) {
                const dv = this._dist(t, viewer)
                const near = dv < this.detailRadius
                if (near !== t.detailsOn) { t.detailsOn = near; for (const o of t.details) o.visible = near }
                const shade = dv < 40
                if (shade !== t.treeShadows) { t.treeShadows = shade; for (const o of t.trees) o.castShadow = shade }
                const show = dv < 900
                if (show !== t.treesOn) { t.treesOn = show; for (const o of t.trees) o.visible = show }
            }
            const d = t.always ? 0 : this._dist(t, focus)
            if (t.state === 'loaded' && d > this.unloadRadius) this._unload(t)
            else if (t.state === 'idle' && d < this.loadRadius) cand.push([d, t])
        }
        cand.sort((a, b) => a[0] - b[0])
        for (const [, t] of cand) {
            if (this.loading >= this.maxConcurrent) break
            this._load(t)
        }
    }

    async _load(t) {
        if (t.state === 'loaded' || t.state === 'loading') return t.promise
        t.state = 'loading'
        this.loading++
        t.promise = this.loader.loadAsync('/tiles/' + t.file).then((gltf) => {
            const root = gltf.scene
            t.details = []
            t.trees = []
            t.treeShadows = null
            root.traverse((o) => { this._prepare(o); if (o.userData.detail) t.details.push(o); if (o.isInstancedMesh) t.trees.push(o) })
            t.detailsOn = true
            if (t.state === 'loading') {
                this.group.add(root)
                t.root = root
                t.state = 'loaded'
            }
        }).catch((err) => {
            console.error('tile failed', t.file, err)
            t.state = 'idle'
        }).finally(() => {
            this.loading--
            this.onChange?.()
        })
        return t.promise
    }

    _prepare(o) {
        if (!o.isMesh) return
        const kind = o.userData.kind || o.parent?.userData?.kind
        const matName = o.material?.name || ''
        if (matName === 'b2_water' && this.waterMaterial) {
            o.material = this.waterMaterial
            o.receiveShadow = false
            return
        }
        const flat = kind === 'terrain' || kind === 'ground' || kind === 'water' || kind === 'markings' || kind === 'kerb' || kind === 'skirt'
        o.castShadow = !flat
        o.receiveShadow = true
        if (kind === 'markings' || kind === 'kerb' || kind === 'props' || kind === 'skirt') o.userData.detail = true
        if (o.isInstancedMesh) { o.castShadow = true; o.frustumCulled = true; o.computeBoundingSphere() }
        if (this.materials) this.materials.replace(o)
        const m = o.material
        if (m) {
            if (m.map) m.map.anisotropy = this.aniso
            if (m.alphaTest > 0 || m.transparent) { m.alphaToCoverage = false; m.side = THREE.DoubleSide }
        }
        if (!['terrain', 'ground', 'markings', 'kerb', 'skirt'].includes(kind)) this.pickables.add(o)
    }

    _unload(t) {
        if (!t.root) { t.state = 'idle'; return }
        this.group.remove(t.root)
        t.root.traverse((o) => {
            if (!o.isMesh) return
            this.pickables.delete(o)
            o.geometry?.dispose()
            if (o.material && o.material !== this.waterMaterial && !o.material.userData.shared) {
                o.material.map?.dispose()
                o.material.dispose()
            }
        })
        t.root = null
        t.state = 'idle'
        this.onChange?.()
    }
}
