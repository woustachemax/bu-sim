import * as THREE from 'three'
import { Sky } from 'three/examples/jsm/objects/Sky.js'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'

const LAT = 42.35 * Math.PI / 180
const DECL = 12 * Math.PI / 180

export const GOLDEN_HOUR = 18.75

export function sunDirection(hour) {
    const H = (hour - 12.85) * 15 * Math.PI / 180
    const sinEl = Math.sin(LAT) * Math.sin(DECL) + Math.cos(LAT) * Math.cos(DECL) * Math.cos(H)
    const el = Math.asin(sinEl)
    const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(LAT) - Math.tan(DECL) * Math.cos(LAT)) + Math.PI
    return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el))
}

const smooth = THREE.MathUtils.smoothstep
const lerp = THREE.MathUtils.lerp

function setSkyParams(u, golden, night) {
    u.rayleigh.value = lerp(0.8, 1.25, golden)
    u.mieCoefficient.value = lerp(0.0018, 0.0026, golden)
    u.mieDirectionalG.value = 0.86
    u.cloudCoverage.value = 0.22
    u.cloudDensity.value = 0.35
    u.showSunDisc.value = night > 0.5 ? 0 : 1
}

export function buildEnvironment(renderer, scene, { hdri = null } = {}) {
    const sky = new Sky()
    sky.scale.setScalar(40000)
    const su = sky.material.uniforms
    scene.add(sky)

    const starGeo = new THREE.BufferGeometry()
    const sp = []
    for (let i = 0; i < 2500; i++) {
        const u = Math.random(), v = Math.random() * 0.5 + 0.5
        const th = u * Math.PI * 2, ph = Math.acos(2 * v - 1)
        sp.push(Math.sin(ph) * Math.cos(th) * 15000, Math.cos(ph) * 15000, Math.sin(ph) * Math.sin(th) * 15000)
    }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3))
    const starMat = new THREE.PointsMaterial({ color: '#ffffff', size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false })
    const stars = new THREE.Points(starGeo, starMat)
    scene.add(stars)

    const sun = new THREE.DirectionalLight('#ffd2a0', 4)
    sun.castShadow = true
    sun.shadow.mapSize.set(4096, 4096)
    const S = 260
    Object.assign(sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S, near: 10, far: 4000 })
    sun.shadow.bias = -0.0003
    sun.shadow.normalBias = 0.6
    sun.shadow.radius = 4
    sun.shadow.blurSamples = 12
    scene.add(sun, sun.target)

    const hemi = new THREE.HemisphereLight('#7fa6e6', '#4a3c2e', 0.15)
    scene.add(hemi)

    scene.fog = new THREE.FogExp2('#c8a98a', 0.00016)

    const pmrem = new THREE.PMREMGenerator(renderer)
    const envScene = new THREE.Scene()
    const envSky = new Sky()
    envSky.scale.setScalar(1000)
    envSky.material.uniforms.cloudCoverage.value = 0
    envScene.add(envSky)
    let envRT = null
    let hdriTex = null
    let hdriAzimuth = 0

    const state = { hour: GOLDEN_HOUR, night: 0, golden: 1, sunDir: new THREE.Vector3(), hdri: !!hdri }

    const horizon = new THREE.Color(), zenith = new THREE.Color()
    const warm = new THREE.Color(), white = new THREE.Color('#fff6ea'), moon = new THREE.Color('#9fb4ff')
    const fogDay = new THREE.Color('#aebfd2'), fogGold = new THREE.Color('#b8b4b4'), fogNight = new THREE.Color('#0d1322')

    function applyHour(hour) {
        state.hour = hour
        const dir = sunDirection(hour)
        state.sunDir.copy(dir)
        su.sunPosition.value.copy(dir)
        const el = dir.y
        const night = smooth(-el, -0.02, 0.12)
        const golden = 1 - smooth(el, 0.12, 0.5)
        state.night = night
        state.golden = golden
        setSkyParams(su, golden, night)

        if (el > -0.05) {
            sun.position.copy(dir).multiplyScalar(2000)
            warm.setHSL(0.068, 1.0, 0.58)
            sun.color.copy(white).lerp(warm, golden)
            sun.intensity = lerp(3.4, 5.2, golden) * smooth(el, -0.03, 0.06)
        } else {
            sun.position.set(-600, 1500, 900)
            sun.color.copy(moon)
            sun.intensity = 1.1
        }

        hemi.intensity = lerp(0.22, 0.1, golden) * (1 - night) + 0.05 + 0.75 * night
        hemi.color.setHSL(0.6, 0.55 + 0.1 * night, 0.62 - 0.12 * night)
        hemi.groundColor.setHSL(0.08 + 0.5 * night, 0.35 - 0.1 * night, 0.28 - 0.1 * night)

        horizon.setHSL(0.585, lerp(0.35, 0.3, golden), 0.7 - 0.62 * night - 0.06 * golden)
        zenith.setHSL(0.61, 0.7, 0.42 - 0.37 * night)
        scene.fog.color.copy(fogDay).lerp(fogGold, golden).lerp(fogNight, night)
        scene.fog.density = lerp(0.0001, 0.00013, golden) + 0.00006 * night
        starMat.opacity = night

        renderer.toneMappingExposure = lerp(0.42, 0.5, golden) + 0.15 * night

        if (hdriTex) {
            scene.environment = hdriTex
            const rot = hdriAzimuth - Math.atan2(dir.z, dir.x)
            scene.environmentRotation.set(0, rot, 0)
            scene.environmentIntensity = lerp(0.9, 0.7, golden) * (1 - night) + 0.03
            return
        }
        const eu = envSky.material.uniforms
        setSkyParams(eu, golden, night)
        eu.cloudCoverage.value = 0
        eu.showSunDisc.value = 0
        eu.sunPosition.value.copy(dir)
        if (envRT) envRT.dispose()
        envRT = pmrem.fromScene(envScene, 0, 1, 2000)
        scene.environment = envRT.texture
        scene.environmentIntensity = lerp(0.55, 0.45, golden) * (1 - night) + 0.03
    }

    async function loadHdri(url) {
        const tex = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(url)
        tex.mapping = THREE.EquirectangularReflectionMapping
        const img = tex.image, w = img.width, h = img.height, d = img.data
        let best = -1, bx = 0
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4
            const l = d[i] + d[i + 1] + d[i + 2]
            if (l > best) { best = l; bx = x }
        }
        hdriAzimuth = ((bx + 0.5) / w - 0.5) * Math.PI * 2
        hdriTex = pmrem.fromEquirectangular(tex).texture
        tex.dispose()
        applyHour(state.hour)
    }

    function followTarget(target) {
        const snap = 8
        const tx = Math.round(target.x / snap) * snap, tz = Math.round(target.z / snap) * snap
        sun.target.position.set(tx, 0, tz)
        if (state.sunDir.y > -0.05) sun.position.set(tx, 0, tz).addScaledVector(state.sunDir, 2000)
        else sun.position.set(tx - 600, 1500, tz + 900)
        sun.target.updateMatrixWorld()
    }

    const ready = hdri ? loadHdri(hdri) : Promise.resolve()

    return { sky, sun, hemi, state, setHour: applyHour, followTarget, horizon, zenith, ready }
}
