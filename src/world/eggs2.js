import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js'
import { storefront } from './eggs.js'
import { cumulative, sampleAt } from '../lib/geo.js'

const tex = (w, h, draw) => {
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    draw(c.getContext('2d'), w, h)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 8
    return t
}

const signTex = (text, { bg = '#1d1d1d', fg = '#f3ead8', font = 'bold 150px Georgia, serif', border = null } = {}) => tex(2048, 256, (c, w, h) => {
    c.fillStyle = bg; c.fillRect(0, 0, w, h)
    if (border) { c.strokeStyle = border; c.lineWidth = 10; c.strokeRect(14, 14, w - 28, h - 28) }
    c.fillStyle = fg; c.font = font; c.textAlign = 'center'; c.textBaseline = 'middle'
    c.fillText(text, w / 2, h / 2 + 6)
})

function sealTexture() {
    return tex(1024, 1024, (c, w) => {
        const r = w / 2
        c.fillStyle = '#6f5a3c'; c.beginPath(); c.arc(r, r, r - 4, 0, Math.PI * 2); c.fill()
        c.strokeStyle = '#d8c79f'; c.lineWidth = 18
        for (const k of [r - 24, r - 150, r - 170]) { c.beginPath(); c.arc(r, r, k, 0, Math.PI * 2); c.stroke() }
        c.fillStyle = '#e9dcb6'; c.font = 'bold 86px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle'
        const arcText = (txt, rad, start, dir) => {
            const step = 0.115 * dir
            let a = start - step * (txt.length - 1) / 2
            for (const ch of txt) {
                c.save(); c.translate(r + Math.cos(a) * rad, r + Math.sin(a) * rad); c.rotate(a + Math.PI / 2 * dir); c.fillText(ch, 0, 0); c.restore()
                a += step
            }
        }
        arcText('BOSTON UNIVERSITY', r - 88, -Math.PI / 2, 1)
        arcText('1839', r - 88, Math.PI / 2, -1)
        c.fillStyle = '#8f1d1d'; c.beginPath(); c.arc(r, r, r - 190, 0, Math.PI * 2); c.fill()
        c.fillStyle = '#e9dcb6'; c.font = 'bold 260px Georgia, serif'; c.fillText('BU', r, r + 10)
    })
}

function rockGeometry(seed) {
    const g = new THREE.IcosahedronGeometry(1, 4)
    const p = g.attributes.position, v = new THREE.Vector3()
    for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i)
        const n = Math.sin(v.x * 3.1 + seed) * 0.08 + Math.sin(v.y * 4.7 + seed * 2) * 0.06 + Math.sin(v.z * 5.3 + seed * 3) * 0.07 + Math.sin((v.x + v.z) * 9.1) * 0.02
        v.multiplyScalar(1 + n)
        v.y = v.y < -0.35 ? -0.35 : v.y
        p.setXYZ(i, v.x * 1.25, v.y * 0.85 + 0.35, v.z * 1.0)
    }
    g.computeVertexNormals()
    return g
}

function benchMesh() {
    const g = new THREE.Group()
    const wood = new THREE.MeshStandardMaterial({ color: '#5a3b24', roughness: 0.7 })
    const iron = new THREE.MeshStandardMaterial({ color: '#1f2124', roughness: 0.45, metalness: 0.8 })
    for (let i = 0; i < 4; i++) { const s = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.04, 0.09), wood); s.position.set(0, 0.46, -0.2 + i * 0.11); g.add(s) }
    for (let i = 0; i < 3; i++) { const s = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.09, 0.035), wood); s.position.set(0, 0.62 + i * 0.12, -0.29); s.rotation.x = -0.18; g.add(s) }
    for (const x of [-0.85, 0.85]) {
        for (const [w, h, d, y, z] of [[0.06, 0.46, 0.06, 0.23, 0.16], [0.06, 0.92, 0.06, 0.46, -0.28], [0.06, 0.05, 0.52, 0.45, -0.06], [0.06, 0.05, 0.44, 0.68, 0.0]]) {
            const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), iron); b.position.set(x, y, z); g.add(b)
        }
    }
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true } })
    return g
}

function lawnChair(color) {
    const g = new THREE.Group()
    const frame = new THREE.MeshStandardMaterial({ color: '#d7d9db', roughness: 0.35, metalness: 0.8 })
    const cloth = new THREE.MeshStandardMaterial({ color, roughness: 0.85, side: THREE.DoubleSide })
    const seat = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.5), cloth); seat.rotation.x = -Math.PI / 2 + 0.15; seat.position.set(0, 0.3, 0.05); g.add(seat)
    const back = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.62), cloth); back.rotation.x = -0.55; back.position.set(0, 0.52, -0.3); g.add(back)
    for (const x of [-0.29, 0.29]) {
        for (const [a, b] of [[[x, 0, 0.35], [x, 0.36, -0.15]], [[x, 0, -0.35], [x, 0.78, -0.5]], [[x, 0.28, 0.32], [x, 0.3, -0.2]]]) {
            const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A)
            const c = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, d.length(), 6), frame)
            c.position.copy(A).addScaledVector(d, 0.5); c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); g.add(c)
        }
    }
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true } })
    return g
}

class ArenaSound {
    constructor() { this.ctx = null; this.gain = null; this.next = 0 }
    start() {
        if (this.ctx) return
        const AC = window.AudioContext || window.webkitAudioContext
        if (!AC) return
        const ctx = this.ctx = new AC()
        this.gain = ctx.createGain(); this.gain.gain.value = 0; this.gain.connect(ctx.destination)
        const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0)
        let b = 0
        for (let i = 0; i < len; i++) { b = 0.985 * b + 0.015 * (Math.random() * 2 - 1); d[i] = b * 6 }
        this.noise = buf
        const crowd = ctx.createBufferSource(); crowd.buffer = buf; crowd.loop = true
        const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 650; f.Q.value = 0.6
        const g = ctx.createGain(); g.gain.value = 0.35
        crowd.connect(f).connect(g).connect(this.gain); crowd.start()
        this.crowdGain = g
    }
    burst(freq, dur, vol, type = 'bandpass') {
        const ctx = this.ctx, s = ctx.createBufferSource(); s.buffer = this.noise
        const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = 4
        const g = ctx.createGain(), t = ctx.currentTime
        g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur)
        s.connect(f).connect(g).connect(this.gain); s.start(t, Math.random()); s.stop(t + dur + 0.05)
    }
    update(level, t) {
        if (!this.ctx) return
        if (this.ctx.state === 'suspended') this.ctx.resume()
        this.gain.gain.setTargetAtTime(level * 0.5, this.ctx.currentTime, 0.2)
        if (level < 0.02 || t < this.next) return
        const r = Math.random()
        if (r < 0.55) this.burst(2600 + Math.random() * 1200, 0.06, 0.9, 'highpass')
        else if (r < 0.8) this.burst(1500, 0.35, 0.25)
        else { this.crowdGain.gain.setTargetAtTime(1.1, this.ctx.currentTime, 0.1); setTimeout(() => this.crowdGain && this.crowdGain.gain.setTargetAtTime(0.35, this.ctx.currentTime, 0.8), 1400) }
        this.next = t + 0.25 + Math.random() * 0.9
    }
}

export async function addMoreEggs(sys, ctx) {
    const { scene, surfaceAt, plazas, marsh, records, roads, citgo, player, student, anims, heightAt } = ctx
    const seat = (site, obj) => { obj.position.y = site.needsY ? site.layout.built.base : site.point.y }

    const sealPos = new THREE.Vector2(marsh.origin[0], marsh.origin[1]).addScaledVector(new THREE.Vector2(...marsh.facing), 9)
    const sy = (plazas.heightIn(sealPos.x, sealPos.y) ?? surfaceAt(sealPos.x, sealPos.y)) + 0.012
    const seal = new THREE.Mesh(new THREE.CircleGeometry(1.5, 64), new THREE.MeshStandardMaterial({ map: sealTexture(), roughness: 0.35, metalness: 0.55 }))
    seal.rotation.x = -Math.PI / 2
    seal.rotation.z = Math.atan2(marsh.facing[0], marsh.facing[1])
    seal.position.set(sealPos.x, sy, sealPos.y)
    seal.receiveShadow = true
    sys.add({ id: 'seal', caption: 'You stepped on the seal. Good luck graduating in four years.', pos: seal.position.clone(), radius: 1.45, object: seal })

    const rb = new THREE.Vector3(175.6, 0, -56.4)
    rb.y = surfaceAt(rb.x, rb.z)
    const benchG = new THREE.Group()
    benchG.add(benchMesh())
    const dog = ctx.rhettModel.clone(true)
    dog.scale.setScalar(1.6)
    dog.position.set(0.45, 0.48, -0.05)
    dog.rotation.y = -Math.PI / 2
    benchG.add(dog)
    benchG.position.copy(rb)
    benchG.rotation.y = Math.atan2(rb.x - 150, rb.z + 20)
    const seatWorld = () => benchG.localToWorld(new THREE.Vector3(-0.45, 0, 0.05))
    sys.add({ id: 'rhettbench', caption: () => player.sitting ? 'Sitting with Rhett on the Rhett Bench' : 'The Rhett Bench. Press E to sit next to him.', pos: rb.clone(), radius: 4, object: benchG,
        interact: () => { if (player.sitting) player.stand(); else player.sit(seatWorld(), benchG.rotation.y) } })

    const visits = +(localStorage.getItem('bu11.rockvisits') || 0)
    const rockMat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL((visits * 0.173) % 1, 0.75, 0.5), roughness: 0.55, metalness: 0.05 })
    const rock = new THREE.Mesh(rockGeometry(3), rockMat)
    const rp = new THREE.Vector3(-46, 0, -82)
    rp.y = surfaceAt(rp.x, rp.z)
    rock.position.copy(rp)
    rock.scale.setScalar(0.95)
    rock.castShadow = rock.receiveShadow = true
    let rockSeen = false
    sys.add({ id: 'burock', caption: 'The BU Rock, under more than 1,000 layers of paint', pos: rp.clone(), radius: 5, object: rock,
        update: (dt, t, p) => { if (!rockSeen && p && p.distanceTo(rp) < 6) { rockSeen = true; localStorage.setItem('bu11.rockvisits', String(visits + 1)) } } })

    const pav = sys.pre.pavement
    if (pav) {
        const shop = storefront({ width: 5.2, height: 3.3, sign: signTex('PAVEMENT COFFEEHOUSE', { bg: '#151515', fg: '#f1ece2', font: 'bold 130px "Helvetica Neue", Arial, sans-serif' }), door: 'right',
            interior: (g, { width, depth, warm }) => {
                const bar = new THREE.Mesh(new THREE.BoxGeometry(width * 0.5, 1.0, 0.65), new THREE.MeshStandardMaterial({ color: '#c9b79b', roughness: 0.6, emissive: warm, emissiveIntensity: 0.08 }))
                bar.position.set(-width * 0.15, 0.5, -depth + 0.9); g.add(bar)
                for (let i = 0; i < 4; i++) { const t = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.04, 0.7), new THREE.MeshStandardMaterial({ color: '#7b5a3c', roughness: 0.5 })); t.position.set(-width / 2 + 0.7 + i * 1.15, 0.75, -0.9); g.add(t) }
            } })
        shop.position.copy(pav.point); shop.rotation.y = Math.atan2(pav.normal.x, pav.normal.z); seat(pav, shop)
        sys.add({ id: 'pavement', caption: 'Pavement Coffeehouse · 736 Commonwealth Ave', pos: shop.position.clone(), radius: 7, object: shop,
            update: (dt, t, p, night) => { for (const m of shop.userData.interiorMats) m.emissiveIntensity = (m === shop.userData.interiorMats[0] ? 0.35 : 0.08) + night * 0.9 } })
    }

    const dug = sys.pre.dugout
    if (dug) {
        const g = new THREE.Group()
        const stone = new THREE.MeshStandardMaterial({ color: '#8d877d', roughness: 0.85 })
        const rail = new THREE.MeshStandardMaterial({ color: '#1b1b1b', roughness: 0.4, metalness: 0.8 })
        for (let i = 0; i < 3; i++) { const s = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.18, 0.32), stone); s.position.set(0, -0.09 - i * 0.18, 0.9 - i * 0.32); g.add(s) }
        const well = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.02, 0.6), stone); well.position.set(0, -0.55, 0.1); g.add(well)
        for (const x of [-0.85, 0.85]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 1.3), rail); r.position.set(x, 0.9, 0.6); g.add(r); for (const z of [0.05, 1.2]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.9, 6), rail); post.position.set(x, 0.45, z); g.add(post) } }
        const door = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.1, 0.06), new THREE.MeshStandardMaterial({ color: '#2d1d14', roughness: 0.6 })); door.position.set(0, 0.5, 0.0); g.add(door)
        const sign = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.55, 0.1), new THREE.MeshStandardMaterial({ map: signTex('DUGOUT CAFE', { bg: '#0f2a4a', fg: '#e8e0c8', font: 'bold 170px "Arial Black", Arial, sans-serif' }), roughness: 0.6 }))
        sign.position.set(0, 2.9, 0.08); g.add(sign)
        const note = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.4), new THREE.MeshStandardMaterial({ map: tex(256, 340, (c, w, h) => { c.fillStyle = '#f4f1e8'; c.fillRect(0, 0, w, h); c.fillStyle = '#222'; c.font = 'bold 44px Arial'; c.textAlign = 'center'; c.fillText('CLOSED', w / 2, 120) }), roughness: 0.9 }))
        note.position.set(0.25, 1.1, 0.035); g.add(note)
        g.position.copy(dug.point); g.rotation.y = Math.atan2(dug.normal.x, dug.normal.z); seat(dug, g)
        g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true } })
        sys.add({ id: 'dugout', caption: 'The Dugout Cafe · 722 Commonwealth Ave, three steps down. Closed in January 2026 after 92 years.', pos: g.position.clone(), radius: 6, object: g })
    }

    const tony = sys.pre.tony
    if (tony) {
        const shop = storefront({ width: 5.6, height: 3.3, sign: signTex("T. ANTHONY'S PIZZERIA", { bg: '#f4efe4', fg: '#b3121b', font: 'bold 150px Georgia, serif', border: '#1a4f2b' }), door: 'left',
            interior: (g, { width, depth, warm }) => {
                const counter = new THREE.Mesh(new THREE.BoxGeometry(width * 0.6, 1.05, 0.7), new THREE.MeshStandardMaterial({ color: '#8c2a22', roughness: 0.6, emissive: warm, emissiveIntensity: 0.1 }))
                counter.position.set(width * 0.1, 0.53, -depth + 1.0); g.add(counter)
                for (let i = 0; i < 6; i++) { const f = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.4), new THREE.MeshStandardMaterial({ color: ['#a31919', '#f0e6d0', '#1f3c88'][i % 3], roughness: 0.8 })); f.position.set(-width / 2 + 0.6 + i * 0.75, 2.3, -depth + 0.03); g.add(f) }
            } })
        shop.position.copy(tony.point); shop.rotation.y = Math.atan2(tony.normal.x, tony.normal.z); seat(tony, shop)
        sys.add({ id: 'tanthonys', caption: "T. Anthony's Pizzeria · 1016 Commonwealth Ave", pos: shop.position.clone(), radius: 8, object: shop,
            update: (dt, t, p, night) => { for (const m of shop.userData.interiorMats) m.emissiveIntensity = (m === shop.userData.interiorMats[0] ? 0.55 : 0.12) + night * 1.0; shop.userData.signMat.emissiveIntensity = 0.3 + night * 0.9 } })
    }

    const beach = new THREE.Vector3(-22, 0, -78)
    beach.y = surfaceAt(beach.x, beach.z)
    const bg = new THREE.Group()
    const chairs = ['#2f6f9f', '#c23b22', '#e8c547', '#3a8f5a', '#f2f2f2']
    const spots = [[-6, -2, 0.3], [-4.6, -2.4, 0.1], [3, 1, 2.6], [6.5, -3, -0.5], [-1, 5, 3.0]]
    spots.forEach(([dx, dz, yaw], i) => { const c = lawnChair(chairs[i]); c.position.set(dx, 0, dz); c.rotation.y = yaw; bg.add(c) })
    const towel = (dx, dz, yaw, color) => { const t = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.9), new THREE.MeshStandardMaterial({ color, roughness: 0.95 })); t.rotation.x = -Math.PI / 2; t.rotation.z = yaw; t.position.set(dx, 0.015, dz); t.receiveShadow = true; bg.add(t) }
    const lying = [[0, -1, 0.4, '#d9534f', 'back'], [1.5, -0.6, 0.5, '#5bc0de', 'front'], [-2.5, 2.5, -0.9, '#f0ad4e', 'back'], [4.5, 3.2, 1.3, '#9b59b6', 'front']]
    for (const [dx, dz, yaw, col, pose] of lying) {
        towel(dx, dz, yaw, col)
        if (!student) continue
        const s = SkeletonUtils.clone(student)
        s.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = true } })
        s.rotation.order = 'YXZ'
        s.rotation.set(pose === 'back' ? -Math.PI / 2 : Math.PI / 2, -yaw, 0)
        s.position.set(dx, 0.12, dz)
        const holder = new THREE.Group()
        holder.add(s)
        bg.add(holder)
    }
    bg.position.copy(beach)
    sys.add({ id: 'beach', caption: 'BU Beach. Close your eyes and Storrow Drive sounds like surf.', pos: beach.clone(), radius: 14, object: bg })

    if (citgo) {
        const cg = new THREE.Vector3(citgo.x, 0, citgo.z)
        cg.y = surfaceAt(cg.x, cg.z)
        sys.add({ id: 'citgo', caption: () => ctx.night() > 0.5 ? 'The Citgo sign, lit up over Kenmore Square since 1965' : 'The Citgo sign over Kenmore Square. Come back after dark.', pos: cg, radius: 45, object: null })
    }

    const arena = sys.pre.arena
    if (arena) {
        const sound = new ArenaSound()
        addEventListener('pointerdown', () => sound.start(), { once: true })
        addEventListener('keydown', () => sound.start(), { once: true })
        const door = arena.point.clone()
        door.y = surfaceAt(door.x + arena.normal.x * 2, door.z + arena.normal.z * 2)
        sys.add({ id: 'agganis', caption: 'Agganis Arena · Terrier hockey on the other side of the door', pos: door, radius: 12, object: null,
            update: (dt, t, p) => { if (!p) return; const d = p.distanceTo(door); sound.update(THREE.MathUtils.clamp(1 - (d - 3) / 22, 0, 1), t) } })
    }

    const route = marathonRoute(roads)
    let marathon = null
    const toggleMarathon = () => {
        if (!marathon) marathon = buildMarathon({ route, student, anims, heightAt, surfaceAt })
        marathon.group.visible = !marathon.group.visible
        if (marathon.group.visible && !marathon.added) { scene.add(marathon.group); marathon.added = true }
        sys.marathonOn = marathon.group.visible
    }
    addEventListener('keydown', (e) => { if (e.code === 'KeyM' && e.target.tagName !== 'INPUT') toggleMarathon() })
    sys.add({ id: 'marathon', caption: () => sys.marathonOn ? 'Marathon Monday. The runners turn onto Comm Ave at Kenmore.' : '', pos: new THREE.Vector3(770, 0, 196), radius: 160, object: null, hidden: true,
        update: (dt) => { if (marathon?.group.visible) marathon.update(dt) } })
    return { toggleMarathon }
}

function marathonRoute(roads) {
    const beacon = [[430, 318], [500, 293], [565, 269], [630, 245], [688, 223], [753, 193]]
    const comm = [[773, 196], [807, 182], [865, 164], [930, 158]]
    return beacon.concat(comm)
}

function buildMarathon({ route, student, anims, heightAt, surfaceAt }) {
    const group = new THREE.Group()
    group.name = 'marathon'
    group.visible = false
    const cum = cumulative(route)
    const L = cum.at(-1)
    const runners = []
    const runClip = anims?.run, idleClip = anims?.idle
    const N = 26
    for (let i = 0; i < N && student; i++) {
        const s = SkeletonUtils.clone(student)
        s.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false } })
        const mixer = new THREE.AnimationMixer(s)
        if (runClip) { const a = mixer.clipAction(runClip); a.play(); a.time = Math.random() * runClip.duration; a.timeScale = 0.9 + Math.random() * 0.25 }
        group.add(s)
        runners.push({ s, mixer, d: Math.random() * L, speed: 3.6 + Math.random() * 1.4, lane: (Math.random() - 0.5) * 7 })
    }
    const crowd = []
    for (let i = 0; i < 34 && student; i++) {
        const s = SkeletonUtils.clone(student)
        s.traverse(o => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = true } })
        const mixer = new THREE.AnimationMixer(s)
        if (idleClip) { const a = mixer.clipAction(idleClip); a.play(); a.time = Math.random() * idleClip.duration }
        const d = (i / 34) * L, side = i % 2 ? 1 : -1
        const [x, z, dx, dz] = sampleAt(route, cum, d)
        const px = x - dz * side * 8.5, pz = z + dx * side * 8.5
        s.position.set(px, surfaceAt(px, pz), pz)
        s.rotation.y = Math.atan2(dz * side, -dx * side) + Math.PI
        group.add(s)
        crowd.push({ s, mixer })
    }
    const barrier = new THREE.MeshStandardMaterial({ color: '#2b5fae', roughness: 0.6, metalness: 0.3 })
    for (let d = 4; d < L; d += 3) for (const side of [1, -1]) {
        const [x, z, dx, dz] = sampleAt(route, cum, d)
        const b = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.0, 0.06), barrier)
        const px = x - dz * side * 7.2, pz = z + dx * side * 7.2
        b.position.set(px, heightAt(px, pz) + 0.75, pz)
        b.rotation.y = Math.atan2(-dz, dx)
        group.add(b)
    }
    let t = 0
    const update = (dt) => {
        t += dt
        for (const r of runners) {
            r.d = (r.d + r.speed * dt) % L
            const [x, z, dx, dz] = sampleAt(route, cum, r.d)
            const px = x - dz * r.lane, pz = z + dx * r.lane
            r.s.position.set(px, heightAt(px, pz) + 0.26, pz)
            r.s.rotation.y = Math.atan2(dx, dz)
            r.mixer.update(dt)
        }
        for (const c of crowd) c.mixer.update(dt)
    }
    return { group, update }
}
