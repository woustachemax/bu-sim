import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js'
import { pairs, cumulative, sampleAt } from '../lib/geo.js'

const WALKABLE = new Set(['footway', 'pedestrian', 'path'])
const HOODIES = [[0.62, 0.12, 0.12], [0.13, 0.19, 0.36], [0.2, 0.2, 0.22], [0.55, 0.55, 0.57], [0.78, 0.66, 0.42], [0.35, 0.18, 0.42], [0.1, 0.1, 0.1], [0.28, 0.45, 0.3]]

function recolor(img, rgb) {
    const c = document.createElement('canvas')
    c.width = img.width; c.height = img.height
    const g = c.getContext('2d')
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height), p = d.data
    for (let i = 0; i < p.length; i += 4) {
        const r = p[i] / 255, gg = p[i + 1] / 255, b = p[i + 2] / 255
        const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), sat = mx - mn
        if (!(gg >= r && gg > b + 0.02 && sat > 0.05 && mx > 0.18)) continue
        const l = (mx + mn) / 2 / 0.55
        p[i] = Math.min(255, rgb[0] * l * 255); p[i + 1] = Math.min(255, rgb[1] * l * 255); p[i + 2] = Math.min(255, rgb[2] * l * 255)
    }
    g.putImageData(d, 0, 0)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.flipY = false
    return t
}

export async function buildPedestrians({ scene, data, heightAt, collision, clip, stride, count = 34, radius = 150, extra = [] }) {
    const gltf = await new GLTFLoader().loadAsync('/models/npc.glb')
    const src = gltf.scene
    let baseMat = null
    src.traverse(o => { if (o.isMesh) baseMat = o.material })
    const mats = HOODIES.map(rgb => { const m = baseMat.clone(); m.map = recolor(baseMat.map.image, rgb); return m })
    mats.push(baseMat)
    src.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(src)
    const baseScale = 1.76 / (box.max.y - box.min.y)
    const paths = []
    for (const r of data.roads) {
        if (!WALKABLE.has(r.t)) continue
        const pts = pairs(r.p)
        if (pts.length < 2) continue
        const cum = cumulative(pts)
        if (cum.at(-1) < 12) continue
        paths.push({ pts, cum, a: pts[0], b: pts.at(-1) })
    }
    for (const pts of extra) { const cum = cumulative(pts); paths.push({ pts, cum, a: pts[0], b: pts.at(-1), busy: true }) }
    const ends = new Map()
    const key = ([x, z]) => Math.round(x / 3) + ':' + Math.round(z / 3)
    for (const p of paths) for (const [end, s] of [[p.a, 0], [p.b, 1]]) { const k = key(end); if (!ends.has(k)) ends.set(k, []); ends.get(k).push([p, s]) }
    const group = new THREE.Group()
    group.name = 'pedestrians'
    scene.add(group)
    const people = []
    let seed = 1
    const rnd = () => { const x = Math.sin(seed++ * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x) }
    for (let i = 0; i < count; i++) {
        const o = SkeletonUtils.clone(src)
        const m = mats[i % mats.length]
        const meshes = []
        o.traverse(n => { if (n.isMesh) { n.material = m; n.castShadow = true; n.receiveShadow = true; n.frustumCulled = false; meshes.push(n) } })
        const s = baseScale * (0.93 + rnd() * 0.12)
        o.scale.setScalar(s)
        o.updateMatrixWorld(true)
        const bb = new THREE.Box3().setFromObject(o)
        const foot = -bb.min.y
        const holder = new THREE.Group()
        holder.add(o)
        o.position.y = foot
        group.add(holder)
        const mixer = new THREE.AnimationMixer(o)
        const action = mixer.clipAction(clip)
        action.play()
        action.time = rnd() * clip.duration
        people.push({ holder, mixer, action, meshes, shadow: true, speed: 1.15 + rnd() * 0.35, path: null, s: 0, dir: 1, y: 0, yT: 0, yaw: 0, groundAge: 9, live: false })
    }
    const near = (cx, cz, r) => paths.filter(p => { const m = p.pts[p.pts.length >> 1]; return Math.hypot(m[0] - cx, m[1] - cz) < r })
    const place = (pp, focus, far) => {
        const all = near(focus.x, focus.z, radius)
        if (!all.length) { pp.live = false; pp.holder.visible = false; return }
        const close = all.filter(p => { const m = p.pts[p.pts.length >> 1]; return p.busy || Math.hypot(m[0] - focus.x, m[1] - focus.z) < 80 })
        for (let tries = 0; tries < 10; tries++) {
            const cands = close.length && rnd() < 0.7 ? close : all
            const p = cands[Math.floor(rnd() * cands.length)]
            const s = rnd() * p.cum.at(-1)
            const [x, z] = sampleAt(p.pts, p.cum, s)
            const d = Math.hypot(x - focus.x, z - focus.z)
            if (d > radius || (far && d < 35) || d < 6) continue
            pp.path = p; pp.s = s; pp.dir = rnd() < 0.5 ? 1 : -1
            pp.live = true; pp.holder.visible = true; pp.groundAge = 9
            pp.yT = pp.y = heightAt(x, z) + 0.2
            return
        }
        pp.live = false; pp.holder.visible = false
    }
    const hand = (pp) => {
        const L = pp.path.cum.at(-1)
        const at = pp.dir > 0 ? pp.path.b : pp.path.a
        const opts = (ends.get(key(at)) || []).filter(([p]) => p !== pp.path)
        if (opts.length && rnd() < 0.85) {
            const [p, s] = opts[Math.floor(rnd() * opts.length)]
            pp.path = p; pp.dir = s === 0 ? 1 : -1; pp.s = s === 0 ? 0 : p.cum.at(-1)
        } else { pp.dir *= -1; pp.s = pp.dir > 0 ? 0 : L }
    }
    let started = false
    const update = (dt, focus, enabled) => {
        group.visible = enabled
        if (!enabled) return
        if (!started) { started = true; for (const pp of people) place(pp, focus, false) }
        for (const pp of people) {
            if (!pp.live) { if (rnd() < dt) place(pp, focus, true); continue }
            pp.s += pp.speed * pp.dir * dt
            if (pp.s < 0 || pp.s > pp.path.cum.at(-1)) hand(pp)
            const [x, z, dx, dz] = sampleAt(pp.path.pts, pp.path.cum, THREE.MathUtils.clamp(pp.s, 0, pp.path.cum.at(-1)))
            const d = Math.hypot(x - focus.x, z - focus.z)
            if (d > radius + 40) { place(pp, focus, true); continue }
            const side = 0.55 * pp.dir
            const px = x - dz * side, pz = z + dx * side
            if ((pp.groundAge += dt) > 0.3) {
                pp.groundAge = 0
                const g = d < 120 ? collision.groundHeight(px, pz, heightAt(px, pz) + 2.5, 5) : null
                pp.yT = g ? g.y : heightAt(px, pz) + 0.2
            }
            pp.y = THREE.MathUtils.damp(pp.y, pp.yT, 12, dt)
            const yaw = Math.atan2(dx * pp.dir, dz * pp.dir)
            let dyaw = yaw - pp.yaw
            dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw))
            pp.yaw += dyaw * Math.min(1, dt * 6)
            pp.holder.position.set(px, pp.y, pz)
            pp.holder.rotation.y = pp.yaw
            const close = d < 90
            if (close) { pp.action.timeScale = pp.speed / stride; pp.mixer.update(dt) }
            const sh = d < 60
            if (sh !== pp.shadow) { pp.shadow = sh; for (const n of pp.meshes) n.castShadow = sh }
        }
    }
    return { group, update, count: people.length, paths: paths.length }
}
