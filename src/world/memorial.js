import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

const NOISE = /* glsl */`
float mHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float mNoise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(mHash(i), mHash(i + vec3(1, 0, 0)), f.x), mix(mHash(i + vec3(0, 1, 0)), mHash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(mHash(i + vec3(0, 0, 1)), mHash(i + vec3(1, 0, 1)), f.x), mix(mHash(i + vec3(0, 1, 1)), mHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float mFbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * mNoise(p); p *= 2.03; a *= 0.5; } return s; }
`

function corten() {
    const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.82, metalness: 0.35, side: THREE.DoubleSide, envMapIntensity: 0.8 })
    m.onBeforeCompile = (sh) => {
        sh.vertexShader = 'varying vec3 vMW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvMW = (modelMatrix * vec4(transformed, 1.0)).xyz;')
        sh.fragmentShader = 'varying vec3 vMW;\n' + NOISE + sh.fragmentShader
            .replace('#include <map_fragment>', `#include <map_fragment>
                float rn = mFbm(vMW * 7.0);
                float streak = mFbm(vec3(vMW.x * 14.0, vMW.y * 2.5, vMW.z * 14.0));
                vec3 rust = mix(vec3(0.24, 0.085, 0.035), vec3(0.42, 0.16, 0.06), rn);
                rust = mix(rust, vec3(0.13, 0.065, 0.04), smoothstep(0.55, 0.8, streak) * 0.75);
                rust = mix(rust, vec3(0.55, 0.26, 0.1), smoothstep(0.72, 0.9, mNoise(vMW * 31.0)) * 0.4);
                diffuseColor.rgb = rust;`)
            .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
                roughnessFactor = 0.7 + 0.25 * rn;`)
    }
    m.customProgramCacheKey = () => 'corten'
    return m
}

function granite(panel) {
    const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: panel ? 0.6 : 0.3, metalness: 0 })
    m.onBeforeCompile = (sh) => {
        sh.vertexShader = 'varying vec3 vMW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvMW = (modelMatrix * vec4(transformed, 1.0)).xyz;')
        sh.fragmentShader = 'varying vec3 vMW;\n' + NOISE + sh.fragmentShader
            .replace('#include <map_fragment>', `#include <map_fragment>
                float g1 = mNoise(vMW * 140.0), g2 = mNoise(vMW * 55.0 + 3.0), g3 = mFbm(vMW * 4.0);
                vec3 base = mix(vec3(0.42, 0.34, 0.32), vec3(0.55, 0.46, 0.43), g3);
                base = mix(base, vec3(0.12, 0.11, 0.11), step(0.78, g1) * 0.85);
                base = mix(base, vec3(0.72, 0.66, 0.62), step(0.86, g2) * 0.6);
                diffuseColor.rgb = base * ${panel ? '0.78' : '1.0'};`)
    }
    m.customProgramCacheKey = () => 'granite' + (panel ? 'p' : '')
    return m
}

export async function loadMemorial({ x, z, y, yaw = 0 }) {
    const gltf = await new GLTFLoader().loadAsync('/models/free_at_last.glb')
    const root = gltf.scene
    const steel = corten(), stone = granite(false), panel = granite(true)
    root.traverse((o) => {
        if (!o.isMesh) return
        const n = o.material?.name || ''
        o.material = n === 'Corten' ? steel : n === 'GranitePanel' ? panel : stone
        o.castShadow = true
        o.receiveShadow = true
    })
    root.position.set(x, y, z)
    root.rotation.y = yaw
    root.name = 'free_at_last'
    return root
}
