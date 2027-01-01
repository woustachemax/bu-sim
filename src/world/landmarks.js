import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { project, pointInRing, cumulative, sampleAt, offsetPolyline, pairs, rand } from '../lib/geo.js'

function citgoTexture() {
    const c = document.createElement('canvas')
    c.width = 512; c.height = 512
    const g = c.getContext('2d')
    g.fillStyle = '#f7f7f4'; g.fillRect(0, 0, 512, 512)
    // trimark: red triangle built from nested chevrons
    const cx = 256, top = 40, base = 300, half = 150
    g.fillStyle = '#e0202a'
    g.beginPath(); g.moveTo(cx, top); g.lineTo(cx + half, base); g.lineTo(cx - half, base); g.closePath(); g.fill()
    g.strokeStyle = '#f7f7f4'; g.lineWidth = 12
    for (let k = 1; k <= 2; k++) {
        const s = 1 - k * 0.3
        g.beginPath()
        g.moveTo(cx - half * s, base - 8); g.lineTo(cx, base - 8 - (base - top - 8) * s); g.lineTo(cx + half * s, base - 8)
        g.stroke()
    }
    g.fillStyle = '#1f3f93'
    g.font = 'bold 132px Arial Black, Arial, sans-serif'
    g.textAlign = 'center'; g.textBaseline = 'middle'
    g.fillText('CITGO', 256, 410)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 8
    return t
}

export function buildLandmarks({ records, roads, scene, heightAt = () => 0, citgoRoof = null }) {
    const group = new THREE.Group()
    group.name = 'landmarks'
    const updaters = []

    // ------------------------------------------------------------ Citgo sign
    const [sx, sz] = project(42.348960, -71.095260)
    let host = records.find(r => !r.hidden && pointInRing(sx, sz, r.ring))
    if (!host) host = records.filter(r => !r.hidden).sort((a, b) => Math.hypot(a.cx - sx, a.cz - sz) - Math.hypot(b.cx - sx, b.cz - sz))[0]
    const roofY = citgoRoof ?? ((host ? heightAt(host.cx, host.cz) : 0) + (host ? host.h : 20))
    const sign = new THREE.Group()
    const tex = citgoTexture()
    const faceMat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.6 })
    const frameMat = new THREE.MeshStandardMaterial({ color: '#2b2b2b', roughness: 0.6, metalness: 0.6 })
    const panel = new THREE.Mesh(new THREE.BoxGeometry(18, 18, 0.6), [frameMat, frameMat, frameMat, frameMat, faceMat, faceMat])
    panel.position.y = 9 + 4
    panel.castShadow = true
    sign.add(panel)
    for (const x of [-7, 0, 7]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.4, 4.4, 0.4), frameMat)
        leg.position.set(x, 2.2, 0)
        sign.add(leg)
    }
    sign.position.set(host ? host.cx : sx, roofY, host ? host.cz : sz)
    sign.rotation.y = Math.PI / 2 + 0.3  // faces up Comm Ave and toward Fenway
    group.add(sign)
    const citgoPos = sign.position.clone().add(new THREE.Vector3(0, 13, 0))
    updaters.push((t, night) => {
        // the real sign lights up in sequence; a gentle pulse reads well here
        const seq = Math.floor(t * 1.2) % 4
        faceMat.emissiveIntensity = night * (seq === 0 ? 0.08 : seq === 1 ? 0.3 : 0.5)
    })

    const [plazaX, plazaZ] = project(42.350357, -71.106512)
    const plaza = new THREE.Vector3(plazaX, 0, plazaZ)
    const plazaY = heightAt(plaza.x, plaza.z)
    const m = new THREE.Matrix4(), q = new THREE.Quaternion()

    // ------------------------------------------------ street lamps + banners
    const lampSpots = [], bannerSpots = []
    for (const r of roads) {
        if (!['primary', 'secondary', 'tertiary', 'residential', 'trunk'].includes(r.t) || r.b) continue
        const pts = pairs(r.p)
        if (pts.length < 2) continue
        const spacing = r.t === 'residential' ? 32 : 28
        const isComm = r.n === 'Commonwealth Avenue'
        for (const side of r.ow ? [1] : [-1, 1]) {
            const edge = offsetPolyline(pts, side * (r.w / 2 + 1.6))
            const cum = cumulative(edge)
            for (let s = spacing / 2; s < cum.at(-1); s += spacing) {
                const [x, z, dx, dz] = sampleAt(edge, cum, s)
                lampSpots.push([x, z, Math.atan2(-dz, dx) + (side > 0 ? Math.PI / 2 : -Math.PI / 2)])
                if (isComm && x > -950 && x < 800) bannerSpots.push([x, z, Math.atan2(-dz, dx)])
            }
        }
    }
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.12, 7, 6)
    poleGeo.translate(0, 3.5, 0)
    const headGeo = new THREE.BoxGeometry(0.9, 0.22, 0.4)
    headGeo.translate(0.45, 7.0, 0)
    const poleMat = new THREE.MeshStandardMaterial({ color: '#25282a', roughness: 0.6, metalness: 0.5 })
    const headMat = new THREE.MeshStandardMaterial({ color: '#333', emissive: '#ffcf8a', emissiveIntensity: 0 })
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, lampSpots.length)
    const heads = new THREE.InstancedMesh(headGeo, headMat, lampSpots.length)
    lampSpots.forEach(([x, z, yaw], i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
        m.compose(new THREE.Vector3(x, heightAt(x, z), z), q, new THREE.Vector3(1, 1, 1))
        poles.setMatrixAt(i, m)
        heads.setMatrixAt(i, m)
    })
    group.add(poles, heads)
    // light pools on the pavement at night (cheap additive decals)
    const poolTex = (() => {
        const c = document.createElement('canvas'); c.width = c.height = 64
        const g = c.getContext('2d')
        const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32)
        gr.addColorStop(0, 'rgba(255,210,150,1)'); gr.addColorStop(1, 'rgba(255,210,150,0)')
        g.fillStyle = gr; g.fillRect(0, 0, 64, 64)
        return new THREE.CanvasTexture(c)
    })()
    const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -48 })
    const poolGeo = new THREE.PlaneGeometry(18, 18)
    poolGeo.rotateX(-Math.PI / 2)
    const pools = new THREE.InstancedMesh(poolGeo, poolMat, lampSpots.length)
    lampSpots.forEach(([x, z, yaw], i) => {
        m.makeTranslation(x + Math.cos(yaw) * 1.2, heightAt(x + Math.cos(yaw) * 1.2, z - Math.sin(yaw) * 1.2) + 0.25, z - Math.sin(yaw) * 1.2)
        pools.setMatrixAt(i, m)
    })
    pools.renderOrder = 2
    group.add(pools)

    const bannerTex = (() => {
        const c = document.createElement('canvas'); c.width = 64; c.height = 160
        const g = c.getContext('2d')
        g.fillStyle = '#cc0000'; g.fillRect(0, 0, 64, 160)
        g.fillStyle = '#fff'; g.font = 'bold 34px Georgia, serif'; g.textAlign = 'center'
        g.fillText('B', 32, 70); g.fillText('U', 32, 110)
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace
        return t
    })()
    const front = new THREE.PlaneGeometry(0.75, 1.9)
    front.translate(0, 0, 0.004)
    const back = new THREE.PlaneGeometry(0.75, 1.9)
    back.rotateY(Math.PI)
    back.translate(0, 0, -0.004)
    const bannerGeo = mergeGeometries([front, back])
    bannerGeo.translate(0.45, 5.2, 0)
    const banners = new THREE.InstancedMesh(bannerGeo, new THREE.MeshStandardMaterial({ map: bannerTex, side: THREE.FrontSide, roughness: 0.8 }), bannerSpots.length)
    bannerSpots.forEach(([x, z, yaw], i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
        m.compose(new THREE.Vector3(x, heightAt(x, z), z), q, new THREE.Vector3(1, 1, 1))
        banners.setMatrixAt(i, m)
    })
    group.add(banners)

    const lampLights = Array.from({ length: 8 }, () => {
        const l = new THREE.PointLight('#ffc98a', 0, 34, 1.6)
        group.add(l)
        return l
    })
    let lampFocusAt = -1
    updaters.push((t, night, focus) => {
        headMat.emissiveIntensity = night * 2.4
        poolMat.opacity = night * 0.42
        for (const l of lampLights) l.intensity = night * 170
        if (!focus || t - lampFocusAt < 0.3) return
        lampFocusAt = t
        const near = lampSpots.map((s, i) => [(s[0] - focus.x) ** 2 + (s[1] - focus.z) ** 2, i]).sort((a, b) => a[0] - b[0])
        lampLights.forEach((l, k) => {
            const s = lampSpots[near[k]?.[1]]
            if (!s) { l.visible = false; return }
            const x = s[0] + Math.cos(s[2]) * 0.9, z = s[1] - Math.sin(s[2]) * 0.9
            l.position.set(x, heightAt(x, z) + 6.7, z)
        })
    })

    const update = (t, night, focus) => updaters.forEach(u => u(t, night, focus))
    plaza.y = plazaY
    return { group, update, citgoPos, plaza, lamps: lampSpots.length }
}
