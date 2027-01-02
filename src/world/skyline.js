import * as THREE from 'three'
import { project, rand } from '../lib/geo.js'

const LANDMARKS = [
    { name: 'Prudential Tower', lat: 42.34712, lon: -71.08246, h: 228, w: 50, d: 50 },
    { name: '200 Clarendon', lat: 42.34930, lon: -71.07500, h: 241, w: 32, d: 90 },
    { name: '111 Huntington', lat: 42.34593, lon: -71.08164, h: 168, w: 40, d: 40 },
    { name: 'Four Seasons One Dalton', lat: 42.34691, lon: -71.08520, h: 225, w: 30, d: 45 },
]

export function buildSkyline({ inner = [-1850, -1050, 1350, 950], outer = 5200, heightAt, waterAt = () => false, uniforms }) {
    const geo = new THREE.BoxGeometry(1, 1, 1)
    geo.translate(0, 0.5, 0)
    const items = []
    const insideInner = (x, z) => x > inner[0] - 30 && x < inner[2] + 30 && z > inner[1] - 30 && z < inner[3] + 30
    const apron = buildApron({ inner, outer: outer + 1500, heightAt, waterAt, uniforms })
    const edgeWater = (x, z) => waterAt(THREE.MathUtils.clamp(x, inner[0] + 2, inner[2] - 2), THREE.MathUtils.clamp(z, inner[1] + 2, inner[3] - 2))
    let k = 0
    for (let i = 0; i < 9000 && items.length < 2600; i++) {
        const a = rand(i * 1.7) * Math.PI * 2
        const r = 1300 + Math.pow(rand(i * 3.1 + 2), 0.7) * (outer - 1300)
        const x = Math.cos(a) * r + 200, z = Math.sin(a) * r
        if (insideInner(x, z) || waterAt(x, z) || edgeWater(x, z)) continue
        const east = Math.max(0, Math.cos(a)) * Math.exp(-Math.pow((r - 2600) / 1400, 2))
        const h = 9 + rand(i * 5.3) * 18 + east * (30 + rand(i * 7.7) * 110) * (rand(i * 2.3) < 0.35 ? 1 : 0.35)
        const w = 18 + rand(i * 11.1) * 40, d = 18 + rand(i * 13.7) * 40
        items.push({ x, z, h, w, d, yaw: rand(i * 17.3) * 0.5 - 0.25 + (rand(i) < 0.5 ? 0 : Math.PI / 2) })
        k++
    }
    for (const L of LANDMARKS) {
        const [x, z] = project(L.lat, L.lon)
        if (!insideInner(x, z)) items.push({ x, z, h: L.h, w: L.w, d: L.d, yaw: -0.5, landmark: true })
    }
    const mat = new THREE.MeshStandardMaterial({ color: '#8d8a86', roughness: 0.75, metalness: 0.1 })
    const u = uniforms || { uNight: { value: 0 } }
    mat.onBeforeCompile = (sh) => {
        sh.uniforms.uNight = u.uNight
        sh.vertexShader = 'varying vec3 vSP;\nvarying vec3 vSN;\nvarying float vSeed;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
            vec4 swp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
            vSP = swp.xyz;
            vSN = normalize(mat3(modelMatrix * instanceMatrix) * objectNormal);
            vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);`)
        sh.fragmentShader = 'varying vec3 vSP;\nvarying vec3 vSN;\nvarying float vSeed;\nuniform float uNight;\n' + sh.fragmentShader
            .replace('#include <map_fragment>', `#include <map_fragment>
                vec3 tint = mix(vec3(0.62, 0.42, 0.34), vec3(0.72, 0.7, 0.66), step(0.45, vSeed));
                tint = mix(tint, vec3(0.42, 0.5, 0.58), step(0.85, vSeed));
                float side = 1.0 - step(0.7, abs(vSN.y));
                vec2 f = vec2(dot(vSP.xz, normalize(vec2(-vSN.z, vSN.x) + 1e-5)), vSP.y);
                vec2 cell = fract(f / vec2(3.2, 3.5));
                float win = side * step(0.25, cell.x) * step(cell.x, 0.8) * step(0.3, cell.y) * step(cell.y, 0.8);
                diffuseColor.rgb = mix(tint, vec3(0.12, 0.14, 0.17), win * 0.8);`)
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
                vec2 id = floor(f / vec2(3.2, 3.5));
                float lit = step(0.62, fract(sin(dot(id + vSeed * 91.0, vec2(41.3, 289.1))) * 17351.7));
                totalEmissiveRadiance += vec3(1.0, 0.8, 0.55) * win * lit * uNight * 1.4;`)
    }
    mat.customProgramCacheKey = () => 'skyline'
    const mesh = new THREE.InstancedMesh(geo, mat, items.length)
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0)
    items.forEach((it, i) => {
        const y = apron.heightAt(it.x, it.z) - 1.5
        q.setFromAxisAngle(Y, it.yaw)
        m.compose(new THREE.Vector3(it.x, y, it.z), q, new THREE.Vector3(it.w, it.h + 3, it.d))
        mesh.setMatrixAt(i, m)
    })
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.frustumCulled = false
    mesh.name = 'skyline'
    const group = new THREE.Group()
    group.name = 'skyline'
    group.add(apron.mesh, mesh)
    return { mesh: group, count: items.length }
}

function buildApron({ inner, outer, heightAt, waterAt, uniforms }) {
    const [x0, z0, x1, z1] = inner
    const edgeY = (x, z) => heightAt(THREE.MathUtils.clamp(x, x0, x1), THREE.MathUtils.clamp(z, z0, z1))
    const outside = (x, z) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1))
    const apronY = (x, z) => edgeY(x, z) - 0.35 - 2.5 * THREE.MathUtils.smoothstep(outside(x, z), 0, 400)
    const rings = [-12, 0, 8, 30, 80, 180, 380, 750, 1400, 2500, 4000, outer]
    const per = 96
    const border = []
    const W = x1 - x0, D = z1 - z0, P = 2 * (W + D)
    for (let i = 0; i < per * 4; i++) {
        let s = (i / (per * 4)) * P
        if (s < W) border.push([x0 + s, z0, 0, -1])
        else if ((s -= W) < D) border.push([x1, z0 + s, 1, 0])
        else if ((s -= D) < W) border.push([x1 - s, z1, 0, 1])
        else { s -= W; border.push([x0, z1 - s, -1, 0]) }
    }
    const n = border.length
    const pos = [], wet = [], idx = []
    for (let r = 0; r < rings.length; r++) {
        const d = rings[r]
        for (const [bx, bz, nx, nz] of border) {
            const cx = bx < x0 + 1 ? -1 : bx > x1 - 1 ? 1 : 0, cz = bz < z0 + 1 ? -1 : bz > z1 - 1 ? 1 : 0
            const ox = cx || nx, oz = cz || nz
            const x = bx + ox * d, z = bz + oz * d
            pos.push(x, d < 0 ? edgeY(bx, bz) - 2 : d === 0 ? edgeY(x, z) - 0.35 : apronY(x, z), z)
            wet.push(waterAt(THREE.MathUtils.clamp(bx, x0 + 3, x1 - 3), THREE.MathUtils.clamp(bz, z0 + 3, z1 - 3)) ? 1 : 0)
        }
    }
    for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < n; i++) {
        const a = r * n + i, b = r * n + (i + 1) % n, c = a + n, e = b + n
        idx.push(a, b, c, b, e, c)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('aWet', new THREE.Float32BufferAttribute(wet, 1))
    geo.setIndex(idx)
    geo.computeVertexNormals()
    const u = uniforms || { uNight: { value: 0 } }
    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, metalness: 0 })
    mat.onBeforeCompile = (sh) => {
        sh.uniforms.uNight = u.uNight
        sh.vertexShader = 'attribute float aWet;\nvarying float vWet;\nvarying vec3 vAP;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
            vWet = aWet;
            vAP = (modelMatrix * vec4(transformed, 1.0)).xyz;`)
        sh.fragmentShader = 'varying float vWet;\nvarying vec3 vAP;\nuniform float uNight;\n' + `
            float aHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
            float aNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
                return mix(mix(aHash(i), aHash(i + vec2(1, 0)), f.x), mix(aHash(i + vec2(0, 1)), aHash(i + vec2(1, 1)), f.x), f.y); }
        ` + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
            float g = aNoise(vAP.xz * 0.004) * 0.6 + aNoise(vAP.xz * 0.02) * 0.4;
            vec2 blk = abs(fract(vAP.xz / vec2(95.0, 70.0)) - 0.5);
            float street = 1.0 - step(0.045, min(blk.x, blk.y));
            vec3 land = mix(vec3(0.2, 0.29, 0.13), vec3(0.3, 0.29, 0.27), smoothstep(0.45, 0.75, g));
            land = mix(land, vec3(0.2, 0.2, 0.21), street * 0.7);
            vec3 river = vec3(0.05, 0.1, 0.14);
            diffuseColor.rgb = mix(land, river, smoothstep(0.35, 0.65, vWet));`)
            .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
            roughnessFactor = mix(0.95, 0.7, smoothstep(0.35, 0.65, vWet));`)
    }
    mat.customProgramCacheKey = () => 'apron'
    const mesh = new THREE.Mesh(geo, mat)
    mesh.name = 'apron'
    mesh.receiveShadow = false
    mesh.frustumCulled = false
    return { mesh, heightAt: apronY }
}
