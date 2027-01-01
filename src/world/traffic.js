import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { cumulative, sampleAt, rand } from '../lib/geo.js'

// ----------------------------------------------------------------- trains
function destTexture() {
    const c = document.createElement('canvas')
    c.width = 512; c.height = 64
    const g = c.getContext('2d')
    g.fillStyle = '#0b0b0b'; g.fillRect(0, 0, 512, 64)
    g.fillStyle = '#ffb21a'; g.font = 'bold 40px "Courier New", monospace'; g.textBaseline = 'middle'
    g.fillText('B  BOSTON COLLEGE', 18, 34)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    return t
}

const LRV_MATS = {}
function lrvMaterials() {
    if (LRV_MATS.white) return LRV_MATS
    LRV_MATS.white = new THREE.MeshPhysicalMaterial({ color: '#e7e6e1', roughness: 0.35, metalness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.2 })
    LRV_MATS.green = new THREE.MeshPhysicalMaterial({ color: '#007a3d', roughness: 0.35, metalness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.2 })
    LRV_MATS.glass = new THREE.MeshStandardMaterial({ color: '#3a4a55', roughness: 0.05, metalness: 0.6, envMapIntensity: 1.6 })
    LRV_MATS.dark = new THREE.MeshStandardMaterial({ color: '#23282b', roughness: 0.6, metalness: 0.4 })
    LRV_MATS.metal = new THREE.MeshStandardMaterial({ color: '#4a4d50', roughness: 0.45, metalness: 0.85 })
    LRV_MATS.roof = new THREE.MeshStandardMaterial({ color: '#8d9194', roughness: 0.6, metalness: 0.4 })
    const dt = destTexture()
    LRV_MATS.dest = new THREE.MeshStandardMaterial({ map: dt, emissiveMap: dt, emissive: '#ffffff', emissiveIntensity: 0.8, roughness: 0.5 })
    LRV_MATS.head = new THREE.MeshStandardMaterial({ color: '#fff7e0', emissive: '#fff2cc', emissiveIntensity: 0.6, roughness: 0.2 })
    return LRV_MATS
}

function roundedRect(w, h, r) {
    const s = new THREE.Shape()
    const x0 = -w / 2, x1 = w / 2
    s.moveTo(x0 + 0.08, 0)
    s.lineTo(x1 - 0.08, 0)
    s.quadraticCurveTo(x1, 0, x1, 0.08)
    s.lineTo(x1, h - r)
    s.quadraticCurveTo(x1, h, x1 - r, h)
    s.lineTo(x0 + r, h)
    s.quadraticCurveTo(x0, h, x0, h - r)
    s.lineTo(x0, 0.08)
    s.quadraticCurveTo(x0, 0, x0 + 0.08, 0)
    return s
}

function lrvGeometry() {
    if (lrvGeometry.cache) return lrvGeometry.cache
    const L = 22.5, W = 2.65, H = 2.95, floor = 0.95
    const out = { white: [], green: [], glass: [], dark: [], metal: [], roof: [], dest: [], head: [] }
    const extrude = (shape, depth, bevel) => {
        const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: 0.12, bevelSegments: 6, curveSegments: 8 })
        g.translate(0, 0, -depth / 2)
        g.rotateY(Math.PI / 2)
        return g
    }
    const upper = extrude(roundedRect(W - 0.24, H - 1.25, 0.42), L - 2.2, 0.95)
    upper.translate(0, floor + 0.95, 0)
    out.white.push(upper)
    const lower = extrude(roundedRect(W - 0.24, 1.05, 0.02), L - 2.2, 0.95)
    lower.translate(0, floor - 0.08, 0)
    out.green.push(lower)
    const stripe = new THREE.BoxGeometry(L - 1.0, 0.1, W + 0.005)
    stripe.translate(0, floor + 1.0, 0)
    out.dark.push(stripe)
    const doors = [-7.4, -2.6, 2.6, 7.4]
    for (const side of [1, -1]) {
        for (let x = -9.6; x <= 9.6; x += 1.6) {
            if (doors.some(d => Math.abs(x - d) < 1.2)) continue
            const w = new THREE.BoxGeometry(1.45, 0.98, 0.04)
            w.translate(x, floor + 1.55, side * (W / 2 + 0.005))
            out.glass.push(w)
        }
        for (const d of doors) {
            const leaf = new THREE.BoxGeometry(1.3, 2.05, 0.05)
            leaf.translate(d, floor + 0.98, side * (W / 2 + 0.01))
            out.dark.push(leaf)
            for (const dx of [-0.32, 0.32]) {
                const pane = new THREE.BoxGeometry(0.5, 1.0, 0.03)
                pane.translate(d + dx, floor + 1.45, side * (W / 2 + 0.04))
                out.glass.push(pane)
            }
        }
    }
    for (const end of [1, -1]) {
        const ws = new THREE.BoxGeometry(0.05, 1.05, W - 0.5)
        ws.translate(end * (L / 2 - 0.05), floor + 1.65, 0)
        out.glass.push(ws)
        const dest = new THREE.PlaneGeometry(1.6, 0.22)
        dest.rotateY(end * Math.PI / 2)
        dest.translate(end * (L / 2 + 0.0), floor + 2.35, 0)
        out.dest.push(dest)
        for (const z of [-0.85, 0.85]) {
            const hl = new THREE.CylinderGeometry(0.09, 0.09, 0.05, 14)
            hl.rotateZ(Math.PI / 2)
            hl.translate(end * (L / 2 - 0.02), floor + 0.55, z)
            out.head.push(hl)
        }
    }
    const art = new THREE.CylinderGeometry(1.25, 1.25, 2.7, 20, 1, true)
    art.scale(0.5, 1, 1)
    art.translate(0, floor + 1.3, 0)
    out.dark.push(art)
    for (const x of [-7.6, 0, 7.6]) {
        const frame = new THREE.BoxGeometry(2.4, 0.35, 2.1)
        frame.translate(x, 0.62, 0)
        out.metal.push(frame)
        for (const dx of [-0.9, 0.9]) for (const z of [-0.72, 0.72]) {
            const wh = new THREE.CylinderGeometry(0.33, 0.33, 0.14, 18)
            wh.rotateX(Math.PI / 2)
            wh.translate(x + dx, 0.33, z)
            out.metal.push(wh)
        }
    }
    const skirt = new THREE.BoxGeometry(L - 3, 0.35, W - 0.5)
    skirt.translate(0, floor - 0.12, 0)
    out.dark.push(skirt)
    for (const x of [-5, 5]) {
        const box = new THREE.BoxGeometry(2.6, 0.32, 1.5)
        box.translate(x, floor + H + 0.05, 0)
        out.roof.push(box)
    }
    const base = new THREE.BoxGeometry(1.2, 0.18, 1.0)
    base.translate(0, floor + H + 0.1, 0)
    out.metal.push(base)
    const bar = (a, b, r = 0.03) => {
        const d = new THREE.Vector3().subVectors(b, a), len = d.length()
        const c = new THREE.CylinderGeometry(r, r, len, 6)
        c.translate(0, len / 2, 0)
        c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()))
        c.translate(a.x, a.y, a.z)
        out.metal.push(c)
    }
    const py = floor + H + 0.18
    bar(new THREE.Vector3(-0.4, py, 0), new THREE.Vector3(0.5, py + 0.9, 0))
    bar(new THREE.Vector3(0.5, py + 0.9, 0), new THREE.Vector3(-0.1, py + 1.7, 0))
    const shoe = new THREE.BoxGeometry(0.12, 0.05, 1.6)
    shoe.translate(-0.1, py + 1.72, 0)
    out.metal.push(shoe)
    const merged = {}
    for (const [k, list] of Object.entries(out)) if (list.length) merged[k] = mergeGeometries(list.map(g => g.index ? g.toNonIndexed() : g).map(g => { g.deleteAttribute('uv'); return g }))
    lrvGeometry.cache = merged
    return merged
}

function makeLRV() {
    const mats = lrvMaterials()
    const geo = lrvGeometry()
    const g = new THREE.Group()
    for (const [k, geom] of Object.entries(geo)) {
        const m = new THREE.Mesh(geom, mats[k])
        m.castShadow = k !== 'glass' && k !== 'dest'
        m.receiveShadow = true
        g.add(m)
    }
    return { g, end: mats.head }
}

export function buildTrains(trainPaths, heightAt = () => 0) {
    const group = new THREE.Group()
    group.name = 'trains'
    const routes = trainPaths
        .map(pts => ({ pts, cum: cumulative(pts) }))
        .filter(r => r.cum.at(-1) > 350)
    const trains = []
    const ends = []
    routes.forEach((r, ri) => {
        const L = r.cum.at(-1)
        const count = Math.max(1, Math.round(L / 900))
        for (let k = 0; k < count; k++) {
            const a = makeLRV(), b = makeLRV()
            group.add(a.g, b.g)
            ends.push(a.end, b.end)
            trains.push({ r, s: (L / count) * k + rand(ri * 9 + k) * 100, speed: 9 + rand(ri + k) * 3, cars: [a.g, b.g], dwell: 0 })
        }
    })
    const update = (dt, night) => {
        for (const t of trains) {
            const L = t.r.cum.at(-1)
            if (t.dwell > 0) t.dwell -= dt
            else {
                t.s += t.speed * dt
                // pause briefly every ~400 m, like stops along Comm Ave
                if (Math.floor(t.s / 400) !== Math.floor((t.s - t.speed * dt) / 400)) t.dwell = 6
            }
            if (t.s > L + 30) t.s = 0
            t.cars.forEach((car, i) => {
                const s = t.s - i * 23
                const visible = s > 0 && s < L
                car.visible = visible
                if (!visible) return
                const [x, z, dx, dz] = sampleAt(t.r.pts, t.r.cum, s)
                car.position.set(x, 0.6 + heightAt(x, z), z)
                car.rotation.y = Math.atan2(-dz, dx)
            })
        }
        LRV_MATS.head.emissiveIntensity = 0.6 + night * 2.4
        LRV_MATS.dest.emissiveIntensity = 0.8 + night * 1.2
    }
    return { group, update, count: trains.length }
}

const PAINTS = ['#f2f2f0', '#18191b', '#7e8186', '#b9bcc0', '#6e1b1b', '#1d3557', '#2e4a33', '#c8b28a', '#b3261e', '#e4e4e2', '#3b3f45', '#5a6b7d']

export async function loadCarModels(url = '/models/cars.glb') {
    const gltf = await new GLTFLoader().loadAsync(url)
    const models = []
    gltf.scene.updateMatrixWorld(true)
    for (const name of ['sedan', 'suv', 'hatchback', 'van']) {
        const node = gltf.scene.getObjectByName(name)
        if (!node) continue
        const parts = []
        node.traverse((o) => {
            if (!o.isMesh) return
            const g = o.geometry.clone()
            g.applyMatrix4(o.matrixWorld)
            let m = o.material
            const n = m.name
            if (n === 'car_glass') m = new THREE.MeshStandardMaterial({ color: '#1b2329', roughness: 0.05, metalness: 0.9, envMapIntensity: 1.4 })
            else if (n === 'car_paint') m = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.28, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.08 })
            else if (n === 'car_head' || n === 'car_tail') { m = m.clone(); m.emissive = new THREE.Color(n === 'car_head' ? '#fff2d0' : '#ff1a10'); m.emissiveIntensity = 0 }
            parts.push({ geometry: g, material: m, paint: n === 'car_paint', light: n === 'car_head' || n === 'car_tail' ? n : null })
        })
        models.push({ name, parts })
    }
    return models
}

export function buildCars(roadPaths, count = 320, heightAt = () => 0, { models, parkedMax = 700, visible = 110, visibleParked = 90 } = {}) {
    const group = new THREE.Group()
    group.name = 'cars'
    const inst = models.map((md) => md.parts.map((pt) => {
        const im = new THREE.InstancedMesh(pt.geometry, pt.material, visible + visibleParked)
        im.count = 0
        im.castShadow = true
        im.receiveShadow = true
        im.frustumCulled = false
        if (pt.paint) im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array((visible + visibleParked) * 3), 3)
        group.add(im)
        return { im, pt }
    }))
    const paths = roadPaths
        .map(p => ({ ...p, cum: cumulative(p.pts), bridge: p.ys.some(y => y > 0.5), hA: heightAt(...p.pts[0]), hB: heightAt(...p.pts.at(-1)) }))
        .filter(p => p.cum.at(-1) > 40)
    const weights = paths.map(p => p.cum.at(-1) * (p.t === 'residential' || p.t === 'unclassified' ? 0.25 : 1.0))
    const total = weights.reduce((a, b) => a + b, 0)
    const pickPath = (r) => {
        let x = r * total
        for (let i = 0; i < paths.length; i++) { x -= weights[i]; if (x <= 0) return paths[i] }
        return paths.at(-1)
    }
    const color = new THREE.Color()
    const cars = []
    let seed = 7
    const spawn = (car, anywhere) => {
        const p = pickPath(rand(seed++))
        const L = p.cum.at(-1)
        car.p = p
        car.dir = p.oneway ? 1 : (rand(seed++) < 0.5 ? 1 : -1)
        car.s = anywhere ? rand(seed++) * L : (car.dir > 0 ? 0 : L)
        car.speed = (p.t === 'residential' || p.t === 'unclassified' ? 7 : p.t.startsWith('motorway') ? 22 : 11) * (0.8 + rand(seed++) * 0.4)
        const lanes = Math.max(1, Math.floor(p.w / 3.3))
        if (p.oneway) car.off = (Math.floor(rand(seed++) * lanes) - (lanes - 1) / 2) * 3.2
        else car.off = Math.max(1.7, p.w / 4)
    }
    for (let i = 0; i < count; i++) {
        const car = { model: Math.floor(rand(i * 13 + 1) * models.length), color: PAINTS[Math.floor(rand(i * 7 + 3) * PAINTS.length)], pos: new THREE.Vector3(), yaw: 0 }
        spawn(car, true)
        cars.push(car)
    }
    const parked = []
    const byDist = paths.slice().sort((a, b) => Math.hypot(...a.pts[a.pts.length >> 1]) - Math.hypot(...b.pts[b.pts.length >> 1]))
    for (const p of byDist) {
        if (!(p.t === 'residential' || p.t === 'tertiary' || p.t === 'unclassified' || p.t === 'secondary') || p.bridge) continue
        const L = p.cum.at(-1)
        const sides = p.oneway ? [1] : [1, -1]
        for (const side of sides) {
            for (let s = 10; s < L - 10 && parked.length < parkedMax; s += 6.2) {
                if (rand(s * 3.1 + p.pts[0][0]) < 0.38) continue
                const [x, z, dx, dz] = sampleAt(p.pts, p.cum, s)
                const off = THREE.MathUtils.clamp(p.w / 2 - 2.1, 1.4, 5) * side
                const px = x - dz * off, pz = z + dx * off
                const k = parked.length
                parked.push({ model: Math.floor(rand(k * 5.3) * models.length), color: PAINTS[Math.floor(rand(k * 2.7 + 1) * PAINTS.length)],
                    pos: new THREE.Vector3(px, heightAt(px, pz) + 0.255, pz), yaw: Math.atan2(-dz * side, dx * side) + (rand(k) - 0.5) * 0.04 })
            }
        }
    }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1)
    let lights = 0
    const moveCar = (car, dt) => {
        car.s += car.speed * dt * car.dir
        const L = car.p.cum.at(-1)
        if (car.s < 0 || car.s > L) spawn(car, false)
        const [x, z, dx0, dz0, seg, t] = sampleAt(car.p.pts, car.p.cum, car.s)
        const dx = dx0 * car.dir, dz = dz0 * car.dir
        const px = x - dz * car.off, pz = z + dx * car.off
        let y
        if (car.p.bridge) {
            const u = car.s / car.p.cum.at(-1)
            y = car.p.hA + (car.p.hB - car.p.hA) * u + 0.26
        } else y = heightAt(px, pz) + 0.255
        car.pos.set(px, y, pz)
        car.yaw = Math.atan2(-dz, dx)
    }
    const near = (list, eye, limit, radius) => {
        const out = []
        for (const c of list) { const d = c.pos.distanceToSquared(eye); if (d < radius * radius) out.push([d, c]) }
        out.sort((a, b) => a[0] - b[0])
        return out.slice(0, limit).map(e => e[1])
    }
    let parkedShown = [], parkedAge = 1
    const update = (dt, eye = null, night = 0) => {
        for (const c of cars) moveCar(c, dt)
        if (!eye) return
        parkedAge += dt
        if (parkedAge > 0.5) { parkedAge = 0; parkedShown = near(parked, eye, visibleParked, 260) }
        const shown = near(cars, eye, visible, 420).concat(parkedShown)
        const counts = models.map(() => 0)
        for (const c of shown) {
            const mi = c.model, k = counts[mi]++
            q.setFromAxisAngle(up, c.yaw)
            m.compose(c.pos, q, one)
            color.set(c.color)
            for (const { im, pt } of inst[mi]) {
                im.setMatrixAt(k, m)
                if (pt.paint) im.setColorAt(k, color)
            }
        }
        inst.forEach((parts, mi) => parts.forEach(({ im, pt }) => {
            im.count = counts[mi]
            im.instanceMatrix.needsUpdate = true
            if (im.instanceColor) im.instanceColor.needsUpdate = true
            if (pt.light && lights !== night) im.material.emissiveIntensity = night * (pt.light === 'car_head' ? 2.5 : 1.6)
        }))
        lights = night
    }
    return { mesh: group, update, parked: parked.length, parkedList: parked }
}
