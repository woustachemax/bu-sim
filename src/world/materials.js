import * as THREE from 'three'

const SETS = {
    asphalt: { id: 'asphalt_02', size: 3.0 },
    asphaltPatch: { id: 'asphalt_04', size: 4.0 },
    sidewalk: { id: 'concrete_pavement', size: 1.8 },
    brickPave: { id: 'red_brick_floor', size: 1.92 },
    brick: { id: 'red_brick', size: 1.4 },
    limestone: { id: 'large_sandstone_blocks_01', size: 3.0 },
    concrete: { id: 'concrete_wall_008', size: 2.7 },
    slate: { id: 'grey_roof_01', size: 8.0 },
    granite: { id: 'granite_tile_04', size: 2.0 },
    grass: { id: 'leafy_grass', size: 2.0 },
}

const RULES = [
    [/^b2_road$/, { set: 'asphalt', mode: 0, patch: true, rough: 0.92, sat: 0.55, vary: 0.16, norm: 0.9 }],
    [/^b2_walk$/, { set: 'sidewalk', mode: 0, rough: 0.9, sat: 0.35, vary: 0.1, color: '#a29a8c' }],
    [/^b2_brickwalk$/, { set: 'brickPave', mode: 0, rough: 0.85, sat: 0.85, vary: 0.12 }],
    [/^(b2_grass|b2_park|b2_sand|terrain)$/, { set: 'grass', mode: 0, rough: 0.97, sat: 0.9, vary: 0.25, norm: 0.7, color: '#4a6a2e' }],
    [/^b2_dirt$/, { set: 'grass', mode: 0, rough: 1, sat: 0.4, vary: 0.2, color: '#6b5a40' }],
    [/^b2_ballast$/, { set: 'asphaltPatch', mode: 0, rough: 1, sat: 0.3, vary: 0.15, scale: 0.35 }],
    [/^b2_kerb$/, { set: 'granite', mode: 1, rough: 0.7, sat: 0.2, vary: 0.08, scale: 0.6 }],
    [/^(b2_brick|b2_brick2|b2_brick3)$/, { set: 'brick', mode: 1, rough: 0.88, sat: 0.9, vary: 0.14 }],
    [/^(b2_concrete|b2_concrete_dk|Concrete|TanConcrete|CreamPaint|b2_tan|b2_white|b2_steel)$/, { set: 'concrete', mode: 1, rough: 0.88, sat: 0.6, vary: 0.1 }],
    [/^(b2_stone2|b2_limestone)$/, { set: 'sidewalk', mode: 1, rough: 0.85, sat: 0.3, vary: 0.06, norm: 0.6, scale: 1.2, color: '#c9bea6' }],
    [/^b2_roof$/, { set: 'asphaltPatch', mode: 1, rough: 0.9, sat: 0.3, vary: 0.12, roofTint: true }],
    [/^Roof$/, { set: 'asphaltPatch', mode: 1, rough: 0.9, sat: 0.3, vary: 0.2 }],
    [/^(b2_slate|Slate)$/, { set: 'slate', mode: 1, rough: 0.8, sat: 0.5, vary: 0.12 }],
    [/^b2_cornice/, { set: 'concrete', mode: 1, rough: 0.82, sat: 0.35, vary: 0.08, scale: 0.8 }],
    [/^b2_entry$/, { set: 'concrete', mode: 1, rough: 0.55, sat: 0.6, vary: 0.05, scale: 0.5, norm: 0.3 }],
    [/^(b2_roof_white|WhiteRoof)$/, { set: 'concrete', mode: 1, rough: 0.75, sat: 0.2, vary: 0.08 }],
]

const NOISE = /* glsl */`
float bHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float bNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(bHash(i), bHash(i + vec2(1, 0)), u.x), mix(bHash(i + vec2(0, 1)), bHash(i + vec2(1, 1)), u.x), u.y);
}
`

export class MaterialLibrary {
    constructor(renderer) {
        this.loader = new THREE.TextureLoader()
        this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy())
        this.sets = {}
        this.cache = new Map()
        this.uniforms = { uNight: { value: 0 } }
    }

    async load() {
        await Promise.all(Object.entries(SETS).map(async ([k, s]) => {
            const [map, normalMap, roughnessMap] = await Promise.all(['diff', 'nor', 'rough'].map(n => this.loader.loadAsync(`/tex/${s.id}_${n}.jpg`)))
            for (const t of [map, normalMap, roughnessMap]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = this.aniso }
            map.colorSpace = THREE.SRGBColorSpace
            this.sets[k] = { ...s, map, normalMap, roughnessMap, avg: averageColor(map.image) }
        }))
    }

    rule(name) { for (const [re, r] of RULES) if (re.test(name)) return r; return null }

    replace(mesh) {
        const src = mesh.material
        if (!src || Array.isArray(src)) return
        const name = src.name || ''
        if (name === 'b2_glass' && mesh.geometry.attributes.uv1) { mesh.material = this.window(); return }
        if (/glass/i.test(name)) { mesh.material = this.glass(src); return }
        if (/^b2_paint_/.test(name)) { mesh.material = this.paint(src); return }
        if (name === 'b2_manhole' || name === 'b2_drain') { mesh.material = this.iron(name); return }
        const r = this.rule(name)
        if (!r || src.map) return
        mesh.material = this.world(name, r.color ? new THREE.Color(r.color) : src.color, r)
    }

    world(name, color, r) {
        const key = name + color.getHexString()
        if (this.cache.has(key)) return this.cache.get(key)
        const set = this.sets[r.set]
        const m = new THREE.MeshStandardMaterial({ map: set.map, normalMap: set.normalMap, roughnessMap: set.roughnessMap, roughness: r.rough, metalness: 0 })
        m.name = name
        const sat = r.sat ?? 1
        const a0 = set.avg
        const al = 0.2126 * a0.r + 0.7152 * a0.g + 0.0722 * a0.b
        const avgD = new THREE.Vector3(al + (a0.r - al) * sat, al + (a0.g - al) * sat, al + (a0.b - al) * sat)
        m.color.copy(color)
        m.normalScale.set(r.norm ?? 1, r.norm ?? 1)
        const u = {
            uTexScale: { value: 1 / (set.size * (r.scale ?? 1)) },
            uMode: { value: r.mode },
            uSat: { value: sat },
            uAvgD: { value: avgD },
            uVar: { value: r.vary ?? 0.1 },
            uPatch: { value: r.patch ? this.sets.asphaltPatch.map : null },
        }
        m.onBeforeCompile = (sh) => {
            Object.assign(sh.uniforms, u)
            sh.vertexShader = 'varying vec3 vBW;\nuniform float uTexScale;\nuniform int uMode;\n' + (r.roofTint ? '#ifndef USE_UV1\nattribute vec2 uv1;\n#endif\nvarying vec2 vRoof;\n' : '') + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
                ${r.roofTint ? 'vRoof = uv1;' : ''}
                vec4 bw = vec4(transformed, 1.0);
                #ifdef USE_INSTANCING
                bw = instanceMatrix * bw;
                #endif
                bw = modelMatrix * bw;
                vec3 bn = normalize(mat3(modelMatrix) * objectNormal);
                vec2 buv;
                if (uMode == 0 || abs(bn.y) > 0.72) buv = vec2(bw.x, -bw.z);
                else { vec2 t = normalize(vec2(-bn.z, bn.x)); buv = vec2(dot(bw.xz, t), bw.y); }
                buv *= uTexScale;
                vBW = bw.xyz;
                #ifdef USE_MAP
                vMapUv = buv;
                #endif
                #ifdef USE_NORMALMAP
                vNormalMapUv = buv;
                #endif
                #ifdef USE_ROUGHNESSMAP
                vRoughnessMapUv = buv;
                #endif`)
            sh.fragmentShader = 'varying vec3 vBW;\nuniform float uSat;\nuniform float uVar;\nuniform vec3 uAvgD;\n' + (r.roofTint ? 'varying vec2 vRoof;\n' : '') + (r.patch ? 'uniform sampler2D uPatch;\n' : '') + NOISE + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
                vec3 btx = diffuseColor.rgb / max(diffuse, vec3(1e-3));
                float bl = dot(btx, vec3(0.2126, 0.7152, 0.0722));
                diffuseColor.rgb = diffuse * mix(vec3(bl), btx, uSat) / max(uAvgD, vec3(0.02));
                float bv = bNoise(vBW.xz * 0.045 + vBW.y * 0.03) * 0.65 + bNoise(vBW.xz * 0.21 + 7.3) * 0.35;
                diffuseColor.rgb *= 1.0 + uVar * (bv - 0.5) * 2.0;
                ${r.roofTint ? `
                if (vRoof.y > 0.5) {
                    float rid = vRoof.x;
                    vec3 roofC = rid < 0.42 ? vec3(0.8, 0.8, 0.78) : rid < 0.66 ? vec3(0.6, 0.6, 0.58) : rid < 0.8 ? vec3(0.52, 0.48, 0.41) : rid < 0.92 ? vec3(0.4, 0.4, 0.4) : vec3(0.22, 0.22, 0.23);
                    float rl = dot(btx, vec3(0.2126, 0.7152, 0.0722)) / max(dot(uAvgD, vec3(0.2126, 0.7152, 0.0722)), 0.02);
                    diffuseColor.rgb = roofC * mix(1.0, rl, 0.35) * (1.0 + 0.5 * uVar * (bv - 0.5));
                }` : ''}
                ${r.patch ? `
                vec2 pc = floor(vBW.xz / vec2(11.0, 6.0));
                float ph = bHash(pc);
                if (ph < 0.2) {
                    vec2 pf = fract(vBW.xz / vec2(11.0, 6.0));
                    vec2 lo = vec2(0.1 + 0.35 * bHash(pc + 3.1), 0.15 + 0.3 * bHash(pc + 5.7));
                    vec2 hi = lo + vec2(0.25 + 0.3 * bHash(pc + 1.3), 0.2 + 0.35 * bHash(pc + 9.2));
                    vec2 e = min(pf - lo, hi - pf);
                    float inside = step(0.0, min(e.x, e.y));
                    vec3 patchC = texture2D(uPatch, vMapUv * 0.8).rgb;
                    float pl = dot(patchC, vec3(0.2126, 0.7152, 0.0722));
                    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(pl) / max(uAvgD.g, 0.02) * diffuse * (0.75 + 0.5 * ph), inside);
                }
                float oil = smoothstep(0.55, 0.9, bNoise(vBW.xz * vec2(0.9, 0.25)));
                diffuseColor.rgb *= 1.0 - 0.18 * oil;` : ''}`)
        }
        m.customProgramCacheKey = () => 'world' + r.mode + (r.patch ? 'p' : '') + (r.roofTint ? 'r' : '')
        m.userData.shared = true
        this.cache.set(key, m)
        return m
    }

    glass(src) {
        const key = 'glass' + src.color.getHexString()
        if (this.cache.has(key)) return this.cache.get(key)
        const m = new THREE.MeshStandardMaterial({ color: src.color.clone().multiplyScalar(0.9), roughness: 0.04, metalness: 0.65, envMapIntensity: 1.35 })
        m.name = src.name
        const u = this.uniforms
        m.onBeforeCompile = (sh) => {
            sh.uniforms.uNight = u.uNight
            sh.vertexShader = 'varying vec3 vGW;\nvarying vec3 vGN;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
                vGW = (modelMatrix * vec4(transformed, 1.0)).xyz;
                vGN = normalize(mat3(modelMatrix) * objectNormal);`)
            sh.fragmentShader = 'varying vec3 vGW;\nvarying vec3 vGN;\nuniform float uNight;\n' + NOISE + sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
                vec2 gt = abs(vGN.y) > 0.7 ? vec2(0.0) : normalize(vec2(-vGN.z, vGN.x));
                vec2 gc = vec2(dot(vGW.xz, gt), vGW.y) / vec2(3.0, 3.6);
                vec2 gf = fract(gc);
                float gId = bHash(floor(gc) + floor(vGW.xz / 40.0));
                float gIn = step(0.1, gf.x) * step(gf.x, 0.9) * step(0.15, gf.y) * step(gf.y, 0.85);
                float gLit = step(gId, 0.36) * gIn * uNight * step(abs(vGN.y), 0.7);
                totalEmissiveRadiance += vec3(1.0, 0.8, 0.55) * gLit * (0.9 + 1.0 * fract(gId * 17.0));`)
        }
        m.customProgramCacheKey = () => 'glassNight'
        m.userData.shared = true
        this.cache.set(key, m)
        return m
    }

    window() {
        if (this.cache.has('window')) return this.cache.get('window')
        const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.05, metalness: 0.6, envMapIntensity: 1.4 })
        m.name = 'window'
        const u = this.uniforms
        m.onBeforeCompile = (sh) => {
            sh.uniforms.uNight = u.uNight
            sh.vertexShader = `varying vec2 vWinUv;\nvarying vec2 vWinSize;\nvarying float vWinId;\nvarying vec3 vBW;\n#ifndef USE_UV1\nattribute vec2 uv1;\n#endif\n` + NOISE + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
                vec4 bw = modelMatrix * vec4(transformed, 1.0);
                vec3 bn = normalize(mat3(modelMatrix) * objectNormal);
                vec2 tg = normalize(vec2(-bn.z, bn.x));
                vec3 ctr = bw.xyz - vec3(tg.x, 0.0, tg.y) * (uv.x - 0.5) * uv1.x - vec3(0.0, 1.0, 0.0) * (uv.y - 0.5) * uv1.y;
                vWinId = bHash(ctr.xz * 0.37 + ctr.y * 1.31);
                vWinUv = uv;
                vWinSize = uv1;
                vBW = bw.xyz;`)
            sh.fragmentShader = `varying vec2 vWinUv;\nvarying vec2 vWinSize;\nvarying float vWinId;\nvarying vec3 vBW;\nuniform float uNight;\nfloat bFrame;\n` + NOISE + sh.fragmentShader
                .replace('#include <map_fragment>', `#include <map_fragment>
                vec2 wp = vWinUv * vWinSize;
                float fw = clamp(min(vWinSize.x, vWinSize.y) * 0.07, 0.04, 0.09);
                float edge = min(min(wp.x, vWinSize.x - wp.x), min(wp.y, vWinSize.y - wp.y));
                float aaw = fwidth(edge) * 1.2 + 1e-4;
                float fr = 1.0 - smoothstep(fw - aaw, fw + aaw, edge);
                if (vWinSize.x > 1.25) fr = max(fr, 1.0 - smoothstep(0.028 - aaw, 0.028 + aaw, abs(wp.x - vWinSize.x * 0.5)));
                if (vWinSize.y > 1.6) fr = max(fr, 1.0 - smoothstep(0.028 - aaw, 0.028 + aaw, abs(wp.y - vWinSize.y * 0.7)));
                float bId = bHash(floor(vBW.xz / 35.0));
                vec3 frameC = bId < 0.35 ? vec3(0.78, 0.77, 0.74) : bId < 0.6 ? vec3(0.12, 0.11, 0.1) : bId < 0.85 ? vec3(0.32, 0.3, 0.27) : vec3(0.55, 0.57, 0.58);
                float inner = edge - fw;
                float ao = smoothstep(0.0, 0.22, inner);
                float topS = smoothstep(0.0, 0.32, vWinSize.y - wp.y - fw);
                float sideS = smoothstep(0.0, 0.12, wp.x - fw);
                vec3 glassC = mix(vec3(0.16, 0.2, 0.24), vec3(0.34, 0.4, 0.45), vWinId) * (0.35 + 0.65 * ao) * (0.55 + 0.45 * topS) * (0.8 + 0.2 * sideS);
                diffuseColor.rgb = mix(glassC, frameC, fr);
                bFrame = fr;`)
                .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
                roughnessFactor = mix(0.035, 0.5, bFrame);`)
                .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
                metalnessFactor = mix(0.55, 0.15, bFrame);`)
                .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
                float lit = step(vWinId, 0.38) * uNight * (1.0 - bFrame);
                totalEmissiveRadiance += vec3(1.0, 0.78, 0.5) * lit * (0.9 + 1.0 * fract(vWinId * 13.0)) * (0.6 + 0.4 * ao);`)
        }
        m.customProgramCacheKey = () => 'window'
        m.userData.shared = true
        this.cache.set('window', m)
        return m
    }

    paint(src) {
        const key = src.name
        if (this.cache.has(key)) return this.cache.get(key)
        const m = new THREE.MeshStandardMaterial({ color: src.color, roughness: 0.6, metalness: 0, alphaTest: 0.5, transparent: false })
        m.name = src.name
        m.onBeforeCompile = (sh) => {
            sh.vertexShader = 'varying vec3 vBW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvBW = (modelMatrix * vec4(transformed, 1.0)).xyz;')
            sh.fragmentShader = 'varying vec3 vBW;\n' + NOISE + sh.fragmentShader.replace('#include <alphatest_fragment>', `
                float wear = bNoise(vBW.xz * 3.1) * 0.55 + bNoise(vBW.xz * 0.35) * 0.45;
                if (wear < 0.27) discard;
                diffuseColor.rgb *= 0.72 + 0.35 * smoothstep(0.27, 0.8, wear);`)
        }
        m.customProgramCacheKey = () => 'paint'
        m.userData.shared = true
        this.cache.set(key, m)
        return m
    }

    iron(name) {
        if (this.cache.has(name)) return this.cache.get(name)
        const c = document.createElement('canvas')
        c.width = c.height = 256
        const g = c.getContext('2d')
        g.fillStyle = '#7f7f7f'; g.fillRect(0, 0, 256, 256)
        if (name === 'b2_manhole') {
            g.strokeStyle = '#5a5a5a'; g.lineWidth = 10
            g.beginPath(); g.arc(128, 128, 118, 0, Math.PI * 2); g.stroke()
            g.lineWidth = 5
            for (let r = 20; r < 110; r += 18) { g.beginPath(); g.arc(128, 128, r, 0, Math.PI * 2); g.stroke() }
            for (let a = 0; a < 12; a++) { g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + Math.cos(a * Math.PI / 6) * 112, 128 + Math.sin(a * Math.PI / 6) * 112); g.stroke() }
        } else {
            g.fillStyle = '#101010'
            for (let x = 14; x < 246; x += 22) g.fillRect(x, 20, 12, 216)
        }
        const tex = new THREE.CanvasTexture(c)
        const m = new THREE.MeshStandardMaterial({ color: name === 'b2_manhole' ? '#3a3734' : '#2b2b2b', roughness: 0.55, metalness: 0.75, map: tex, bumpMap: tex, bumpScale: 2 })
        m.name = name
        m.userData.shared = true
        this.cache.set(name, m)
        return m
    }
}

function averageColor(img) {
    const c = document.createElement('canvas')
    c.width = c.height = 16
    const g = c.getContext('2d')
    g.drawImage(img, 0, 0, 16, 16)
    const d = g.getImageData(0, 0, 16, 16).data
    let r = 0, gg = 0, b = 0
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2] }
    const n = d.length / 4
    return new THREE.Color().setRGB(r / n / 255, gg / n / 255, b / n / 255, THREE.SRGBColorSpace)
}
