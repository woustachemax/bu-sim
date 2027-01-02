import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

const TRUNK_CELL = 6

export class TileStreamer {
    constructor({ scene, renderer, waterMaterial, materials = null, loadRadius = 1100, unloadRadius = 1450, maxConcurrent = 4, detailRadius = 320, cuts = [] }) {
        Object.assign(this, { scene, renderer, waterMaterial, materials, loadRadius, unloadRadius, maxConcurrent, detailRadius, cuts })
        this.loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
        this.tiles = []
        this.loading = 0
        this.group = new THREE.Group()
        this.group.name = 'district'
        scene.add(this.group)
        this.pickables = new Set()
        this.aniso = renderer.capabilities.getMaxAnisotropy()
        this.onChange = null
        this.trunkGrid = new Map()
        this.fade = { uFadeA: { value: new THREE.Vector3() }, uFadeB: { value: new THREE.Vector3() }, uFadeOn: { value: 0 } }
    }

    _trunkKey(x, z) { return Math.floor(x / TRUNK_CELL) * 100000 + Math.floor(z / TRUNK_CELL) }

    addTrunks(list) {
        for (const tr of list) {
            const k = this._trunkKey(tr.x, tr.z)
            if (!this.trunkGrid.has(k)) this.trunkGrid.set(k, [])
            this.trunkGrid.get(k).push(tr)
        }
    }

    removeTrunks(list) {
        for (const tr of list) {
            const a = this.trunkGrid.get(this._trunkKey(tr.x, tr.z))
            const i = a ? a.indexOf(tr) : -1
            if (i >= 0) a.splice(i, 1)
        }
    }

    trunksNear(x, z, out = []) {
        out.length = 0
        const cx = Math.floor(x / TRUNK_CELL), cz = Math.floor(z / TRUNK_CELL)
        for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) {
            const a = this.trunkGrid.get(i * 100000 + j)
            if (a) for (const tr of a) out.push(tr)
        }
        return out
    }

    trunksOf(im) {
        const g = im.geometry
        if (!g.boundingBox) g.computeBoundingBox()
        const bb = g.boundingBox, h = bb.max.y - bb.min.y, pos = g.attributes.position
        let r = 0
        for (let i = 0; i < pos.count; i++) if (pos.getY(i) < bb.min.y + h * 0.12) r = Math.max(r, Math.hypot(pos.getX(i), pos.getZ(i)))
        const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), out = []
        for (let i = 0; i < im.count; i++) {
            im.getMatrixAt(i, m)
            m.premultiply(im.matrixWorld).decompose(p, q, sc)
            if (sc.x < 0.01) continue
            out.push({ x: p.x, z: p.z, r: Math.max(0.12, r * sc.x * 0.9), y0: p.y + bb.min.y * sc.y, y1: p.y + (bb.min.y + h * 0.6) * sc.y })
        }
        return out
    }

    fadeFoliage(mat, k = 1) {
        if (mat.userData.fade) return
        mat.userData.fade = true
        const u = this.fade, prev = mat.onBeforeCompile
        mat.onBeforeCompile = (sh, r) => {
            prev?.call(mat, sh, r)
            Object.assign(sh.uniforms, u)
            sh.vertexShader = 'varying vec3 vFW;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
                vec4 fw = vec4(transformed, 1.0);
                #ifdef USE_INSTANCING
                fw = instanceMatrix * fw;
                #endif
                vFW = (modelMatrix * fw).xyz;`)
            sh.fragmentShader = 'varying vec3 vFW;\nuniform vec3 uFadeA;\nuniform vec3 uFadeB;\nuniform float uFadeOn;\n' + sh.fragmentShader.replace('void main() {', `void main() {
                if (uFadeOn > 0.5) {
                    vec3 ab = uFadeB - uFadeA;
                    float tr = dot(vFW - uFadeA, ab) / max(dot(ab, ab), 1e-4);
                    float t = clamp(tr, 0.0, 1.0);
                    float d = length(vFW - (uFadeA + ab * t));
                    ${k === 'solid' ? `float keep = max(smoothstep(0.45, 0.95, d), smoothstep(0.8, 0.96, t)) * smoothstep(0.25, 0.8, length(vFW - uFadeA));` : `float r = mix(0.9, 1.4, t) * ${(+k).toFixed(2)};
                    float keep = tr < -0.05 || tr > 0.92 ? 1.0 : smoothstep(r * 0.5, r, d) * smoothstep(0.3, 1.1, length(vFW - uFadeA));`}
                    float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
                    if (keep < 0.999 && dither > keep) discard;
                }`)
        }
        const key = mat.customProgramCacheKey?.bind(mat)
        mat.customProgramCacheKey = () => (key ? key() : '') + 'fade' + k
        mat.needsUpdate = true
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
                const shade = dv < 400
                if (shade !== t.treeShadows) { t.treeShadows = shade; for (const o of t.trees) o.castShadow = shade }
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
            root.updateMatrixWorld(true)
            root.traverse((o) => { this._prepare(o); if (o.userData.detail) t.details.push(o); if (o.isInstancedMesh) t.trees.push(o) })
            t.detailsOn = true
            t.trunks = []
            for (const o of t.trees) if (/trunk/i.test(o.material?.name || '')) t.trunks.push(...this.trunksOf(o))
            if (t.state === 'loading') {
                this.addTrunks(t.trunks)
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

    _inCut(x, z, y, pick) {
        for (const c of this.cuts) {
            if (!pick(c) || y > c.ymax) continue
            let inside = false
            const r = c.ring
            for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
                if ((r[i][1] > z) !== (r[j][1] > z) && x < (r[j][0] - r[i][0]) * (z - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside
            }
            if (inside) return true
        }
        return false
    }

    _applyCuts(o, kind) {
        if (!this.cuts.length) return
        if (o.isInstancedMesh && kind === 'trees') {
            const m = new THREE.Matrix4(), p = new THREE.Vector3(), zero = new THREE.Matrix4().makeScale(0, 0, 0)
            let hit = false
            for (let i = 0; i < o.count; i++) {
                o.getMatrixAt(i, m)
                p.setFromMatrixPosition(m).applyMatrix4(o.matrixWorld)
                if (this._inCut(p.x, p.z, -Infinity, c => c.trees)) { o.setMatrixAt(i, zero); hit = true }
            }
            if (hit) o.instanceMatrix.needsUpdate = true
            return
        }
        if (kind !== 'osmb' || o.isInstancedMesh) return
        const g = o.geometry, pos = g.attributes.position
        const idx = g.index ? g.index.array : Array.from({ length: pos.count }, (_, i) => i)
        const v = new THREE.Vector3(), c = new THREE.Vector3()
        const keep = []
        let cut = 0
        for (let i = 0; i < idx.length; i += 3) {
            c.set(0, 0, 0)
            for (let k = 0; k < 3; k++) c.add(v.fromBufferAttribute(pos, idx[i + k]).applyMatrix4(o.matrixWorld))
            c.multiplyScalar(1 / 3)
            if (this._inCut(c.x, c.z, c.y, () => true)) { cut++; continue }
            keep.push(idx[i], idx[i + 1], idx[i + 2])
        }
        if (cut) { g.setIndex(keep); g.computeBoundingSphere(); g.computeBoundingBox() }
    }

    _prepare(o) {
        if (!o.isMesh) return
        const kind = o.userData.kind || o.parent?.userData?.kind
        this._applyCuts(o, kind)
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
        if (kind === 'trees' && o.material) { if (/leaf/i.test(o.material.name)) this.fadeFoliage(o.material, 1) }
        else if (o.material && !o.isInstancedMesh && !['terrain', 'ground', 'water', 'markings', 'kerb', 'skirt'].includes(kind) && o.material !== this.waterMaterial) this.fadeFoliage(o.material, 'solid')
        const m = o.material
        if (m) {
            if (m.map) m.map.anisotropy = this.aniso
            if (m.alphaTest > 0 || m.transparent) { m.alphaToCoverage = false; m.side = THREE.DoubleSide }
        }
        if (!['terrain', 'ground', 'markings', 'kerb', 'skirt'].includes(kind)) this.pickables.add(o)
    }

    _unload(t) {
        if (t.trunks) { this.removeTrunks(t.trunks); t.trunks = null }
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
