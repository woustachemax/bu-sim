import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { cumulative, sampleAt, rand } from '../lib/geo.js'

const clean = (g) => { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k); if (!n.attributes.uv) n.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2)); return n }
const box = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return clean(g) }
const cyl = (r0, r1, h, x, y, z, seg = 12, rx = 0, rz = 0) => { const g = new THREE.CylinderGeometry(r0, r1, h, seg); if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); g.translate(x, y, z); return clean(g) }

function benchParts() {
    const wood = [], iron = []
    for (let i = 0; i < 4; i++) wood.push(box(1.8, 0.035, 0.085, 0, 0.45, -0.18 + i * 0.105))
    for (let i = 0; i < 3; i++) { const g = box(1.8, 0.085, 0.03, 0, 0.6 + i * 0.11, -0.27); g.rotateX(-0.2); wood.push(g) }
    for (const x of [-0.78, 0.78]) {
        iron.push(box(0.05, 0.44, 0.05, x, 0.22, 0.14), box(0.05, 0.86, 0.05, x, 0.43, -0.25), box(0.05, 0.05, 0.5, x, 0.43, -0.05), box(0.05, 0.04, 0.42, x, 0.66, 0.0))
    }
    return { wood: mergeGeometries(wood), iron: mergeGeometries(iron) }
}

function hydrantParts() {
    const body = [cyl(0.13, 0.15, 0.55, 0, 0.32, 0, 16), cyl(0.2, 0.2, 0.06, 0, 0.05, 0, 16), cyl(0.15, 0.15, 0.06, 0, 0.62, 0, 16),
        cyl(0.11, 0.14, 0.12, 0, 0.71, 0, 16), cyl(0.03, 0.05, 0.08, 0, 0.8, 0, 8),
        cyl(0.055, 0.055, 0.14, 0.15, 0.45, 0, 10, 0, Math.PI / 2), cyl(0.055, 0.055, 0.14, -0.15, 0.45, 0, 10, 0, Math.PI / 2), cyl(0.075, 0.075, 0.13, 0, 0.42, 0.15, 12, Math.PI / 2)]
    const caps = [cyl(0.065, 0.065, 0.03, 0.23, 0.45, 0, 6, 0, Math.PI / 2), cyl(0.065, 0.065, 0.03, -0.23, 0.45, 0, 6, 0, Math.PI / 2), cyl(0.085, 0.085, 0.03, 0, 0.42, 0.22, 6, Math.PI / 2)]
    return { body: mergeGeometries(body), caps: mergeGeometries(caps) }
}

function rackParts() {
    const steel = []
    for (const x of [-0.9, 0, 0.9]) {
        const t = new THREE.TorusGeometry(0.38, 0.025, 8, 16, Math.PI)
        t.translate(x, 0.55, 0)
        steel.push(clean(t), cyl(0.025, 0.025, 0.55, x - 0.38, 0.275, 0, 8), cyl(0.025, 0.025, 0.55, x + 0.38, 0.275, 0, 8))
    }
    return { steel: mergeGeometries(steel) }
}

function signParts() {
    const pole = [cyl(0.035, 0.035, 3.2, 0, 1.6, 0, 10), cyl(0.05, 0.05, 0.06, 0, 3.22, 0, 10)]
    const a = box(1.1, 0.2, 0.02, 0.0, 2.95, 0)
    const b = box(1.1, 0.2, 0.02, 0.0, 2.72, 0)
    b.rotateY(Math.PI / 2)
    b.translate(0, 0, 0)
    return { pole: mergeGeometries(pole), blades: mergeGeometries([a, b]) }
}

function instanced(geo, mat, mats) {
    const m = new THREE.InstancedMesh(geo, mat, mats.length)
    mats.forEach((x, i) => m.setMatrixAt(i, x))
    m.castShadow = true
    m.receiveShadow = true
    m.computeBoundingSphere()
    return m
}

export function buildProps({ roadPaths, heightAt, sidewalk = 0.41, bounds = [-1400, -600, 1100, 500] }) {
    const group = new THREE.Group()
    group.name = 'props'
    const benches = [], hydrants = [], racks = [], signs = []
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), S = new THREE.Vector3(1, 1, 1)
    const at = (x, z, yaw) => { Q.setFromAxisAngle(Y, yaw); return new THREE.Matrix4().compose(new THREE.Vector3(x, heightAt(x, z) + sidewalk, z), Q, S) }
    const inB = (x, z) => x > bounds[0] && x < bounds[2] && z > bounds[1] && z < bounds[3]
    let k = 0
    for (const p of roadPaths) {
        if (p.ys.some(y => y > 0.5)) continue
        const cum = cumulative(p.pts), L = cum.at(-1)
        if (L < 30) continue
        const major = p.t === 'primary' || p.t === 'secondary' || p.t === 'tertiary' || p.t === 'trunk'
        for (const side of [1, -1]) {
            for (let s = 12 + rand(k++) * 20; s < L - 12; s += major ? 38 : 55) {
                const [x, z, dx, dz] = sampleAt(p.pts, cum, s)
                const nx = -dz * side, nz = dx * side
                const yaw = Math.atan2(-dz, dx)
                const r = rand(s * 1.7 + x)
                if (!inB(x, z)) continue
                if (r < 0.22) {
                    const o = p.w / 2 + 0.7
                    hydrants.push(at(x + nx * o, z + nz * o, yaw))
                } else if (r < 0.5 && major) {
                    const o = p.w / 2 + 3.2
                    benches.push(at(x + nx * o, z + nz * o, yaw + (side > 0 ? Math.PI : 0)))
                } else if (r < 0.68) {
                    const o = p.w / 2 + 2.4
                    racks.push(at(x + nx * o, z + nz * o, yaw))
                }
            }
            if (p.name && inB(...p.pts[0])) {
                const [x, z, dx, dz] = sampleAt(p.pts, cum, 4)
                const o = p.w / 2 + 1.0
                signs.push({ m: at(x - dz * o * side, z + dx * o * side, Math.atan2(-dz, dx)), name: p.name })
            }
        }
    }
    const woodM = new THREE.MeshStandardMaterial({ color: '#6b4a2f', roughness: 0.75 })
    const ironM = new THREE.MeshStandardMaterial({ color: '#1e2022', roughness: 0.5, metalness: 0.7 })
    const redM = new THREE.MeshStandardMaterial({ color: '#b3231c', roughness: 0.45, metalness: 0.3 })
    const capM = new THREE.MeshStandardMaterial({ color: '#c9c9c4', roughness: 0.4, metalness: 0.6 })
    const steelM = new THREE.MeshStandardMaterial({ color: '#9aa0a5', roughness: 0.3, metalness: 0.9 })
    const b = benchParts(), h = hydrantParts(), r = rackParts(), sp = signParts()
    group.add(instanced(b.wood, woodM, benches), instanced(b.iron, ironM, benches))
    group.add(instanced(h.body, redM, hydrants), instanced(h.caps, capM, hydrants))
    group.add(instanced(r.steel, steelM, racks))
    const names = [...new Set(signs.map(s => s.name))].slice(0, 96)
    const atlas = document.createElement('canvas')
    atlas.width = 1024; atlas.height = 96 * 48
    const g = atlas.getContext('2d')
    g.fillStyle = '#0f5a32'; g.fillRect(0, 0, atlas.width, atlas.height)
    g.fillStyle = '#ffffff'; g.font = 'bold 30px "Helvetica Neue", Arial, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'center'
    names.forEach((n, i) => { g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.strokeRect(6, i * 48 + 6, atlas.width - 12, 36); g.fillText(n.replace('Street', 'St').replace('Avenue', 'Ave').replace('Road', 'Rd'), atlas.width / 2, i * 48 + 25) })
    const tex = new THREE.CanvasTexture(atlas)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 8
    const usable = signs.filter(s => names.includes(s.name))
    group.add(instanced(sp.pole, ironM, usable.map(s => s.m)))
    const bladeM = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 })
    const bladeGeo = sp.blades.clone()
    const uv = bladeGeo.attributes.uv
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), uv.getY(i))
    const idx = new Float32Array(usable.length)
    usable.forEach((s, i) => { idx[i] = names.indexOf(s.name) })
    bladeGeo.setAttribute('nameIdx', new THREE.InstancedBufferAttribute(idx, 1))
    bladeM.onBeforeCompile = (sh) => {
        sh.uniforms.uRows = { value: atlas.height / 48 }
        sh.vertexShader = 'attribute float nameIdx;\nuniform float uRows;\n' + sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
            #ifdef USE_MAP
            vMapUv = vec2(uv.x, 1.0 - (nameIdx + 1.0 - uv.y) / uRows);
            #endif`)
    }
    bladeM.customProgramCacheKey = () => 'streetblade'
    const blades = instanced(bladeGeo, bladeM, usable.map(s => s.m))
    group.add(blades)
    return { group, counts: { benches: benches.length, hydrants: hydrants.length, racks: racks.length, signs: usable.length } }
}
