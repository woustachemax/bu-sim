import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { buildInfill, frontEdge, ringEdges } from './infill.js'
import { pointInRing } from '../lib/geo.js'

const STORE_KEY = 'bu11.found'

function canvasTex(w, h, draw) {
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    draw(c.getContext('2d'), w, h)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 8
    return t
}

function glassMat() {
    return new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.04, metalness: 0, transmission: 0, transparent: true, opacity: 0.22, envMapIntensity: 1.4, depthWrite: false })
}

export function storefront({ width = 6, height = 3.4, depth = 3.2, sign, signH = 0.85, interior, frame = '#1c1c1c', door = 'right', warm = '#ffc98a', flush = false }) {
    const g = new THREE.Group()
    const frameM = new THREE.MeshStandardMaterial({ color: frame, roughness: 0.45, metalness: 0.6 })
    const wallM = new THREE.MeshStandardMaterial({ color: '#f1e4cf', roughness: 0.85, emissive: warm, emissiveIntensity: 0.35 })
    const floorM = new THREE.MeshStandardMaterial({ color: '#6b5747', roughness: 0.7, emissive: warm, emissiveIntensity: 0.08 })
    const box = (w, h, d, m, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); g.add(b); return b }
    if (flush) {
        const glow = canvasTex(256, 256, (c, w, h) => { const gr = c.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#f7d7a8'); gr.addColorStop(1, '#8a5a34'); c.fillStyle = gr; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(40,20,10,0.55)'; for (let x = 20; x < w; x += 46) c.fillRect(x, 150, 24, 106) })
        wallM.map = glow; wallM.emissiveMap = glow; wallM.emissive.set('#ffffff'); wallM.emissiveIntensity = 0.5
        box(width - 0.1, height - 0.1, 0.02, wallM, 0, height / 2, -0.03)
    } else {
        box(width, 0.04, depth, floorM, 0, 0.02, -depth / 2)
        box(width, 0.04, depth, wallM, 0, height, -depth / 2)
        box(width, height, 0.04, wallM, 0, height / 2, -depth)
        box(0.04, height, depth, wallM, -width / 2, height / 2, -depth / 2)
        box(0.04, height, depth, wallM, width / 2, height / 2, -depth / 2)
        if (interior) interior(g, { width, height, depth, warm })
    }
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(width - 0.1, height - 0.2), glassMat())
    glass.position.set(0, height / 2 + 0.05, flush ? 0.0 : -0.05)
    glass.renderOrder = 2
    g.add(glass)
    box(width + 0.24, 0.12, 0.18, frameM, 0, 0.06, 0)
    box(width + 0.24, 0.12, 0.18, frameM, 0, height, 0)
    for (const x of [-width / 2, width / 2]) box(0.12, height, 0.18, frameM, x, height / 2, 0)
    const dx = door === 'right' ? width / 2 - 0.65 : -width / 2 + 0.65
    for (const x of [dx - 0.55, dx + 0.55]) box(0.07, height, 0.12, frameM, x, height / 2, 0)
    box(1.1, 0.07, 0.12, frameM, dx, 2.25, 0)
    const handle = box(0.03, 0.5, 0.05, new THREE.MeshStandardMaterial({ color: '#c8c8c8', metalness: 1, roughness: 0.25 }), dx + (door === 'right' ? -0.4 : 0.4), 1.1, 0.06)
    handle.castShadow = false
    for (let x = -width / 2 + 1.6; x < width / 2 - 1.3; x += 1.6) if (Math.abs(x - dx) > 0.8) box(0.06, height, 0.1, frameM, x, height / 2, 0)
    if (sign) {
        const sm = new THREE.MeshStandardMaterial({ map: sign, emissiveMap: sign, emissive: '#ffffff', emissiveIntensity: 0.25, roughness: 0.5 })
        const s = new THREE.Mesh(new THREE.BoxGeometry(width + 0.3, signH, 0.12), [frameM, frameM, frameM, frameM, sm, frameM])
        s.position.set(0, height + signH / 2 + 0.08, 0.04)
        g.add(s)
        g.userData.signMat = sm
    }
    g.userData.interiorMats = [wallM, floorM]
    g.traverse(o => { if (o.isMesh) { o.receiveShadow = true; o.castShadow = o.material !== wallM } })
    return g
}

function nudPobSign() {
    return canvasTex(2048, 256, (c, w, h) => {
        c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h)
        c.font = 'bold 170px "Arial Narrow", "Helvetica Neue Condensed", Impact, sans-serif'
        c.textAlign = 'center'; c.textBaseline = 'middle'
        c.lineJoin = 'round'
        c.lineWidth = 26; c.strokeStyle = '#ff1a1a'; c.strokeText('Nud Pob Thai Cuisine', w / 2, h / 2 + 8)
        c.fillStyle = '#ffffff'; c.fillText('Nud Pob Thai Cuisine', w / 2, h / 2 + 8)
        c.lineWidth = 4; c.strokeStyle = '#d40000'; c.strokeText('Nud Pob Thai Cuisine', w / 2, h / 2 + 8)
    })
}

function menuBoard(items) {
    return canvasTex(1024, 512, (c, w, h) => {
        c.fillStyle = '#141414'; c.fillRect(0, 0, w, h)
        c.fillStyle = '#ffcf4a'; c.font = 'bold 56px sans-serif'; c.fillText('MENU', 40, 80)
        c.font = '40px sans-serif'; c.fillStyle = '#f4f4f4'
        items.forEach((it, i) => c.fillText(it, 40, 160 + i * 70))
    })
}

function fullersSign() {
    return canvasTex(2048, 320, (c, w, h) => {
        c.fillStyle = '#143524'; c.fillRect(0, 0, w, h)
        c.strokeStyle = '#c9a44a'; c.lineWidth = 10; c.strokeRect(18, 18, w - 36, h - 36)
        c.fillStyle = '#e9d9a6'; c.textAlign = 'center'; c.textBaseline = 'middle'
        c.font = 'bold 150px Georgia, "Times New Roman", serif'
        c.fillText("Fuller's BU Pub", w / 2, h / 2 + 6)
    })
}

export class EggSystem {
    constructor({ scene, labels }) {
        this.scene = scene
        this.labels = labels
        this.eggs = []
        this.found = new Set(JSON.parse(localStorage.getItem(STORE_KEY) || '[]'))
        this.group = new THREE.Group()
        this.group.name = 'eggs'
        scene.add(this.group)
        this.active = null
        this.statics = []
    }

    get count() { return this.found.size }

    interact() { this.active?.interact?.() }

    add(egg) {
        this.eggs.push(egg)
        if (egg.object) this.group.add(egg.object)
        return egg
    }

    captionFor(p) {
        let best = null
        for (const e of this.eggs) {
            if (!e.pos) continue
            const d = Math.hypot(p.x - e.pos.x, p.z - e.pos.z)
            if (d < e.radius && Math.abs(p.y - e.pos.y) < 8 && (!best || d < best.d)) best = { e, d }
        }
        if (best && !this.found.has(best.e.id)) {
            this.found.add(best.e.id)
            localStorage.setItem(STORE_KEY, JSON.stringify([...this.found]))
        }
        this.active = best?.e || null
        return best ? (typeof best.e.caption === 'function' ? best.e.caption() : best.e.caption) : ''
    }

    update(dt, t, player, night) {
        for (const e of this.eggs) e.update?.(dt, t, player, night)
    }
}

export function shopSite(sys, { placeOnFacade, records }, x, z, dir, width = 6, height = 3.4) {
    const hit = placeOnFacade(x, z, dir)
    if (hit && Math.hypot(hit.point.x - x, hit.point.z - z) < 12) return hit
    const rec = records.find(r => !r.hidden && pointInRing(x, z, r.ring)) || records.find(r => pointInRing(x, z, r.ring))
    if (!rec) return hit
    sys.layouts = sys.layouts || new Map()
    let lay = sys.layouts.get(rec.idx)
    if (!lay) { lay = { rec, layout: ringEdges(rec) }; sys.layouts.set(rec.idx, lay) }
    const fe = frontEdge(lay.layout.edges, x, z, dir)
    if (!fe) return hit
    const s = THREE.MathUtils.clamp(fe.s, width / 2 + 0.3, fe.e.L - width / 2 - 0.3)
    fe.e.openings.push({ s0: s - width / 2 - 0.12, s1: s + width / 2 + 0.12, h: height + 0.1 })
    const n = new THREE.Vector3(fe.e.n[0], 0, fe.e.n[1])
    const p = new THREE.Vector3(fe.e.a[0] + fe.e.t[0] * s, 0, fe.e.a[1] + fe.e.t[1] * s)
    return { point: p, normal: n, layout: lay, needsY: true }
}

export function finalizeInfill(sys, { materials, surfaceAt }) {
    for (const lay of (sys.layouts || new Map()).values()) {
        if (lay.built) continue
        const inf = buildInfill(lay.rec, { materials, surfaceAt, layout: lay.layout })
        lay.built = inf
        sys.group.add(inf.group)
        sys.statics.push(inf.group)
        for (const f of lay.fixups || []) f(inf.base)
    }
}

export async function addFirstEggs(sys, ctx) {
    const { surfaceAt, records, gltfLoader = new GLTFLoader() } = ctx
    const placeOnFacade = (x, z, dir, w, h) => shopSite(sys, ctx, x, z, dir, w, h)
    const seat = (site, obj) => { if (site.needsY) { (site.layout.fixups = site.layout.fixups || []).push(y => { obj.position.y = y }) } else obj.position.y = site.point.y }
    const nud = placeOnFacade(-62.6, 76.7, [0, -1], 6.4, 3.3)
    if (nud) {
        const shop = storefront({
            width: 6.4, height: 3.3, sign: nudPobSign(), door: 'left',
            interior: (g, { width, depth, warm }) => {
                const counter = new THREE.Mesh(new THREE.BoxGeometry(width * 0.55, 1.05, 0.7), new THREE.MeshStandardMaterial({ color: '#7a4d2b', roughness: 0.6, emissive: warm, emissiveIntensity: 0.1 }))
                counter.position.set(width * 0.12, 0.53, -depth + 1.0)
                g.add(counter)
                const board = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2), new THREE.MeshBasicMaterial({ map: menuBoard(['Pad Thai', 'Crispy Chicken Basil', 'Chicken Mango Curry', 'Kimchi Fried Rice']) }))
                board.position.set(width * 0.12, 2.35, -depth + 0.05)
                g.add(board)
                for (let i = 0; i < 3; i++) {
                    const tbl = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.04, 20), new THREE.MeshStandardMaterial({ color: '#d9d2c4', roughness: 0.5 }))
                    tbl.position.set(-width / 2 + 0.8 + i * 0.95, 0.75, -0.8)
                    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.75, 8), new THREE.MeshStandardMaterial({ color: '#333' }))
                    leg.position.set(tbl.position.x, 0.375, -0.8)
                    g.add(tbl, leg)
                }
            },
        })
        shop.position.copy(nud.point)
        shop.rotation.y = Math.atan2(nud.normal.x, nud.normal.z)
        seat(nud, shop)
        sys.add({ id: 'nudpob', caption: 'Nud Pob Thai Cuisine · 738 Commonwealth Ave', pos: nud.point.clone(), radius: 9, object: shop,
            update: (dt, t, p, night) => { for (const m of shop.userData.interiorMats) m.emissiveIntensity = (m === shop.userData.interiorMats[0] ? 0.35 : 0.08) + night * 0.9; shop.userData.signMat.emissiveIntensity = 0.25 + night * 0.9 } })
    }

    const pub = placeOnFacade(244.3, -38.1, [0, -1])
    if (pub) {
        const g = new THREE.Group()
        const shop = storefront({ width: 4.2, height: 2.7, depth: 2.5, sign: fullersSign(), signH: 0.62, frame: '#24261f', door: 'right', flush: !pub.layout,
            interior: (gg, { width, depth, warm }) => {
                const bar = new THREE.Mesh(new THREE.BoxGeometry(width * 0.7, 1.08, 0.6), new THREE.MeshStandardMaterial({ color: '#4a2b18', roughness: 0.4, emissive: warm, emissiveIntensity: 0.08 }))
                bar.position.set(-0.3, 0.54, -depth + 0.8)
                gg.add(bar)
                const board = new THREE.Mesh(new THREE.CircleGeometry(0.23, 28), new THREE.MeshStandardMaterial({ color: '#2a2a2a', roughness: 0.8 }))
                board.position.set(width / 2 - 0.05, 1.7, -depth / 2)
                board.rotation.y = -Math.PI / 2
                gg.add(board)
            } })
        g.add(shop)
        const terrace = new THREE.Group()
        const tf = new THREE.MeshStandardMaterial({ color: '#2b2e2a', roughness: 0.5, metalness: 0.5 })
        const tw = 9, td = 5, th = 3
        for (const [x, z] of [[-tw / 2, 0], [tw / 2, 0], [-tw / 2, td], [tw / 2, td], [0, td]]) {
            const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, th, 0.12), tf)
            post.position.set(x, th / 2, z)
            terrace.add(post)
        }
        const roof = new THREE.Mesh(new THREE.BoxGeometry(tw + 0.3, 0.16, td + 0.3), tf)
        roof.position.set(0, th, td / 2)
        terrace.add(roof)
        for (const [w, x, z, ry] of [[tw, 0, td, 0], [td, -tw / 2, td / 2, Math.PI / 2], [td, tw / 2, td / 2, Math.PI / 2]]) {
            const gl = new THREE.Mesh(new THREE.PlaneGeometry(w, th - 0.2), glassMat())
            gl.position.set(x, th / 2, z)
            gl.rotation.y = ry
            terrace.add(gl)
        }
        const deck = new THREE.Mesh(new THREE.BoxGeometry(tw, 0.08, td), new THREE.MeshStandardMaterial({ color: '#8d7a64', roughness: 0.8 }))
        deck.position.set(0, 0.04, td / 2)
        terrace.add(deck)
        terrace.position.set(shop.position.x + 7.2, 0, 0)
        g.add(terrace)
        g.position.copy(pub.point).addScaledVector(pub.normal, pub.layout ? 0 : 0.1)
        g.rotation.y = Math.atan2(pub.normal.x, pub.normal.z)
        seat(pub, g)
        g.traverse(o => { if (o.isMesh) { o.castShadow = !o.material.transparent; o.receiveShadow = true } })
        sys.add({ id: 'fullers', caption: "Fuller's BU Pub · The Castle, 225 Bay State Road", pos: pub.point.clone(), radius: 14, object: g,
            update: (dt, t, p, night) => { for (const m of shop.userData.interiorMats) m.emissiveIntensity = (m === shop.userData.interiorMats[0] ? 0.5 : 0.08) + night * 0.9; shop.userData.signMat.emissiveIntensity = 0.2 + night * 0.7 } })
    }

    sys.pre = {
        pavement: placeOnFacade(-54.2, 78.1, [0, -1], 5.2, 3.3),
        dugout: placeOnFacade(49.0, 102.3, [0, -1], 3.2, 2.6),
        tony: placeOnFacade(-1229.8, -106.8, [0, 1], 5.6, 3.3),
        arena: placeOnFacade(-915.2, -140, [0, 1], 1, 1),
    }
    finalizeInfill(sys, ctx)
    for (const e of sys.eggs) if (e.object) e.pos.y = e.object.position.y
    const cds = records.filter(r => r.name === 'Center for Computing & Data Sciences')
    if (cds.length) {
        const minZ = Math.min(...cds.map(r => r.bb.minZ)), cx = cds.reduce((a, r) => a + r.cx, 0) / cds.length
        const x = cx + 6, z = minZ - 5
        const gltf = await gltfLoader.loadAsync('/models/rhett.glb')
        const dog = gltf.scene
        sys.rhettSource = dog.clone(true)
        const head = dog.getObjectByName('head'), tail = dog.getObjectByName('tail')
        dog.traverse(o => {
            if (!o.isMesh) return
            o.castShadow = true; o.receiveShadow = true
            if (o.material?.name === 'RhettFur') { o.material.vertexColors = true; o.material.roughness = 0.6; o.material.color.set('#ffffff') }
        })
        const y = surfaceAt(x, z)
        dog.position.set(x, y, z)
        dog.rotation.y = Math.PI / 2
        const baseHead = head.rotation.clone(), baseTail = tail.rotation.clone()
        let attention = 0
        const tmp = new THREE.Vector3()
        sys.add({ id: 'rhett', caption: 'Rhett the Boston Terrier, BU mascot', pos: new THREE.Vector3(x, y, z), radius: 7, object: dog,
            update: (dt, t, p) => {
                if (!p) return
                const d = Math.hypot(p.x - x, p.z - z)
                attention = THREE.MathUtils.damp(attention, d < 8 ? 1 : 0, 3, dt)
                tmp.set(p.x - x, 0, p.z - z)
                const want = Math.atan2(-tmp.z, tmp.x)
                let dyaw = want - dog.rotation.y
                dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw))
                dog.rotation.y += dyaw * Math.min(1, dt * 2.5 * attention)
                head.rotation.z = baseHead.z + attention * (0.45 + 0.05 * Math.sin(t * 2.1))
                head.rotation.x = baseHead.x + attention * 0.12 * Math.sin(t * 1.3)
                tail.rotation.y = baseTail.y + Math.sin(t * (6 + 10 * attention)) * (0.15 + 0.75 * attention)
            } })
    }
}
