import * as THREE from 'three'
import { pairs, pointInRing, ringArea, centroid, bbox, rand } from '../lib/geo.js'

// Facade styles -> id used by the shader (see FACADE_GLSL)
export const STYLE_ID = {
    brick: 0, glass: 1, concrete: 2, gothic: 3, warren: 4, stuvi: 5,
    cds: 6, arena: 7, stone: 8, brownstone: 9, commercial: 10,
}

const PALETTE = {
    brick: ['#8a4634', '#7b3d2d', '#945238', '#9c5c45', '#874a3b'],
    brownstone: ['#6e4c3d', '#7a5545', '#5f4336'],
    stone: ['#cbbfa6', '#c2b59b', '#d1c7b2'],
    gothic: ['#c4aa84', '#bda27a', '#c9b08c'],
    concrete: ['#b8b2a7', '#aea89c'],
    glass: ['#7d93a4', '#6f8798'],
    warren: ['#c2b9a6'],
    stuvi: ['#b98362', '#c08d6a'],
    cds: ['#93a9ba'],
    arena: ['#8d5a45'],
    commercial: ['#a49d92', '#9a968e', '#b1a898', '#8f8a82'],
}
const ROOFS = ['#5b5a58', '#63605c', '#545452', '#6b6762', '#4d4c4a']

function pick(arr, seed) {
    return arr[Math.floor(rand(seed) * arr.length) % arr.length]
}

function safeColor(str, fallback) {
    if (!str) return new THREE.Color(fallback)
    try {
        const c = new THREE.Color()
        c.setStyle(str.trim().toLowerCase(), THREE.SRGBColorSpace)
        return c
    } catch {
        return new THREE.Color(fallback)
    }
}

/** Minimum-area oriented bounding rectangle (tries each edge direction). */
function orientedRect(ring) {
    let best = null
    for (let i = 0; i < ring.length - 1; i++) {
        const dx = ring[i + 1][0] - ring[i][0]
        const dz = ring[i + 1][1] - ring[i][1]
        const l = Math.hypot(dx, dz)
        if (l < 0.5) continue
        const ux = dx / l, uz = dz / l
        let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity
        for (const [x, z] of ring) {
            const u = x * ux + z * uz
            const v = -x * uz + z * ux
            minU = Math.min(minU, u); maxU = Math.max(maxU, u)
            minV = Math.min(minV, v); maxV = Math.max(maxV, v)
        }
        const area = (maxU - minU) * (maxV - minV)
        if (!best || area < best.area) best = { area, ux, uz, minU, maxU, minV, maxV }
    }
    if (!best) return null
    let { ux, uz, minU, maxU, minV, maxV } = best
    // make u the long axis
    if (maxV - minV > maxU - minU) {
        ;[ux, uz] = [-uz, ux]
        ;[minU, maxU, minV, maxV] = [minV, maxV, -maxU, -minU]
    }
    const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2
    return {
        cx: cu * ux - cv * uz, cz: cu * uz + cv * ux,
        ux, uz, a: (maxU - minU) / 2, b: (maxV - minV) / 2,
    }
}

export function buildBuildings(data, { skip = () => false } = {}) {
    const pos = [], nor = [], col = [], facade = [], info = []
    const records = []

    const nameIds = new Map()
    const hidden = data.buildings.filter(b => b.hidden)
    const hiddenRings = hidden.map(b => ({ b, ring: pairs(b.o) }))

    const push = (p, n, c, f, inf) => {
        pos.push(p[0], p[1], p[2])
        nor.push(n[0], n[1], n[2])
        col.push(c.r, c.g, c.b)
        facade.push(f[0], f[1])
        info.push(inf[0], inf[1], inf[2], inf[3])
    }

    data.buildings.forEach((b, idx) => {
        const outer = pairs(b.o)
        if (outer.length < 4) return
        const [cx, cz] = centroid(outer)
        let name = b.n
        let bu = !!b.bu
        // unnamed building parts inherit the name of the outline they sit in
        if (!name) {
            const host = hiddenRings.find(h => pointInRing(cx, cz, h.ring))
            if (host) { name = host.b.n; bu = !!host.b.bu }
        }
        if (name && !nameIds.has(name)) nameIds.set(name, nameIds.size)
        const gid = name ? nameIds.get(name) : 20000 + idx
        const rec = {
            idx, gid, name, bu, h: b.h, mh: b.mh, cx, cz, ring: outer,
            bb: bbox(outer), hidden: !!b.hidden, style: b.s,
        }
        records.push(rec)
        if (b.hidden || skip(rec)) return

        const styleId = STYLE_ID[b.s] ?? 0
        const wallColor = b.c ? safeColor(b.c, pick(PALETTE[b.s] || PALETTE.brick, b.id))
            : new THREE.Color(pick(PALETTE[b.s] || PALETTE.brick, b.id))
        // slight per-building jitter so blocks of identical buildings read as separate
        const j = (rand(b.id * 0.37) - 0.5) * 0.08
        wallColor.offsetHSL(0, 0, j)
        const roofColor = b.rc ? safeColor(b.rc, pick(ROOFS, b.id)) : new THREE.Color(pick(ROOFS, b.id + 3))

        const bid = gid
        const top = b.h
        const bottom = b.mh || 0

        // --- roof shape
        let wallTop = top
        let rect = null
        if (b.rf && (b.rf === 'gabled' || b.rf === 'hipped')) {
            rect = orientedRect(outer)
            if (rect && rect.b > 2 && rect.b < 25) {
                const rh = Math.min(rect.b * 0.75, 7)
                wallTop = Math.max(bottom + 2.5, top - rh)
            } else rect = null
        }

        // --- walls (outer + holes)
        const rings = [outer, ...b.hl.map(pairs)]
        rings.forEach((ring, ri) => {
            const sign = Math.sign(ringArea(ring)) || 1
            let u = 0
            for (let i = 0; i < ring.length - 1; i++) {
                const a = ring[i], c = ring[i + 1]
                const dx = c[0] - a[0], dz = c[1] - a[1]
                const L = Math.hypot(dx, dz)
                if (L < 0.05) continue
                // outward normal: for the outer ring it's the side away from the interior
                let nx = -dz / L, nz = dx / L
                if (sign > 0) { nx = -nx; nz = -nz }
                if (ri > 0) { nx = -nx; nz = -nz }
                // winding so the triangle normal matches (nx, nz)
                const flip = (-dz * nx + dx * nz) < 0
                const A = flip ? c : a, C = flip ? a : c
                const uA = flip ? u + L : u, uC = flip ? u : u + L
                const n = [nx, 0, nz]
                const inf = [styleId, 1, bid, wallTop]
                const p0 = [A[0], bottom, A[1]], p1 = [C[0], bottom, C[1]]
                const p2 = [C[0], wallTop, C[1]], p3 = [A[0], wallTop, A[1]]
                push(p0, n, wallColor, [uA, bottom], inf)
                push(p1, n, wallColor, [uC, bottom], inf)
                push(p2, n, wallColor, [uC, wallTop], inf)
                push(p0, n, wallColor, [uA, bottom], inf)
                push(p2, n, wallColor, [uC, wallTop], inf)
                push(p3, n, wallColor, [uA, wallTop], inf)
                u += L
            }
        })

        // --- flat roof (and underside for floating parts)
        const contour = outer.slice(0, -1).map(([x, z]) => new THREE.Vector2(x, z))
        const holes = b.hl.map(h => pairs(h).slice(0, -1).map(([x, z]) => new THREE.Vector2(x, z)))
        let tris
        try { tris = THREE.ShapeUtils.triangulateShape(contour, holes) } catch { tris = [] }
        const all = contour.concat(...holes)
        const faces = (y, up, color, inf) => {
            for (const t of tris) {
                let [i0, i1, i2] = t
                const A = all[i0], B = all[i1], C = all[i2]
                const cy = (B.y - A.y) * (C.x - A.x) - (B.x - A.x) * (C.y - A.y)
                if ((cy < 0) === up) [i1, i2] = [i2, i1]
                for (const k of [i0, i1, i2]) push([all[k].x, y, all[k].y], [0, up ? 1 : -1, 0], color, [all[k].x, all[k].y], inf)
            }
        }
        faces(wallTop, true, roofColor, [styleId, 0, bid, top])
        if (bottom > 0.5) faces(bottom, false, roofColor, [styleId, 0, bid, top])

        // --- gabled roof prism over the oriented rectangle
        if (rect) {
            const { cx: rx, cz: rz, ux, uz, a, b: bb } = rect
            const vx = -uz, vz = ux
            const hip = b.rf === 'hipped' ? Math.min(bb, a * 0.45) : 0
            const y0 = wallTop, y1 = top
            const P = (su, sv, y) => [rx + ux * su + vx * sv, y, rz + uz * su + vz * sv]
            const c00 = P(-a, -bb, y0), c10 = P(a, -bb, y0), c11 = P(a, bb, y0), c01 = P(-a, bb, y0)
            const r0 = P(-a + hip, 0, y1), r1 = P(a - hip, 0, y1)
            const center = [rx, (y0 + y1) / 2, rz]
            const inf = [styleId, 0, bid, top]
            const tri = (p, q, r) => {
                const e1 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]
                const e2 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]]
                let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
                const m = [(p[0] + q[0] + r[0]) / 3 - center[0], (p[1] + q[1] + r[1]) / 3 - center[1], (p[2] + q[2] + r[2]) / 3 - center[2]]
                if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0) { [q, r] = [r, q]; n = n.map(v => -v) }
                const l = Math.hypot(...n) || 1
                n = n.map(v => v / l)
                for (const v of [p, q, r]) push(v, n, roofColor, [v[0], v[2]], inf)
            }
            tri(c00, c10, r1); tri(c00, r1, r0)       // slope 1
            tri(c01, r0, r1); tri(c01, r1, c11)       // slope 2
            tri(c00, r0, c01); tri(c10, c11, r1)      // gable / hip ends
        }
    })

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    geo.setAttribute('aFacade', new THREE.Float32BufferAttribute(facade, 2))
    geo.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 4))
    geo.computeBoundingSphere()

    const uniforms = {
        uNight: { value: 0 },
        uSelected: { value: -1 },
        uTime: { value: 0 },
    }
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.0 })
    mat.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms)
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>
                attribute vec4 aInfo;
                attribute vec2 aFacade;
                varying vec4 vInfo;
                varying vec2 vFacade;`)
            .replace('#include <begin_vertex>', `#include <begin_vertex>
                vInfo = aInfo;
                vFacade = aFacade;`)
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>
                ${FACADE_GLSL}`)
            .replace('#include <color_fragment>', `#include <color_fragment>
                float winMask = 0.0;
                vec2 winCell = vec2(0.0);
                float shade = 1.0;
                facade(vFacade, vInfo, winMask, winCell, shade);
                diffuseColor.rgb *= shade;
                vec3 glassCol = vec3(0.05, 0.075, 0.1);
                diffuseColor.rgb = mix(diffuseColor.rgb, glassCol, winMask);`)
            .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
                roughnessFactor = mix(roughnessFactor, 0.08, winMask);`)
            .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
                metalnessFactor = mix(metalnessFactor, 0.85, winMask);`)
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
                float litRand = hash12(winCell * 1.37 + vec2(vInfo.z * 3.17, vInfo.z * 0.71));
                float lit = step(0.55, litRand);
                vec3 warm = mix(vec3(1.0, 0.72, 0.42), vec3(0.85, 0.9, 1.0), step(0.85, litRand));
                totalEmissiveRadiance += winMask * lit * uNight * warm * 0.7;
                if (abs(vInfo.z - uSelected) < 0.5) totalEmissiveRadiance += vec3(0.55, 0.02, 0.03) * (0.35 + 0.15 * sin(uTime * 4.0));`)
    }
    mat.customProgramCacheKey = () => 'bu-facade-v1'

    const mesh = new THREE.Mesh(geo, mat)
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.name = 'buildings'
    return { mesh, records, uniforms }
}

// GLSL facade generator: procedural windows per style, with distance fade to avoid moiré.
const FACADE_GLSL = /* glsl */`
uniform float uNight;
uniform float uSelected;
uniform float uTime;
varying vec4 vInfo;
varying vec2 vFacade;

float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

void facade(vec2 f, vec4 inf, out float winMask, out vec2 cellId, out float shade) {
    winMask = 0.0; cellId = vec2(0.0); shade = 1.0;
    float style = inf.x;
    if (inf.y < 0.5) {            // roof: subtle noise + parapet-ish darkening
        shade = 0.92 + 0.08 * hash12(floor(f * 0.5));
        return;
    }
    float topH = inf.w;
    float floorH = 3.4, cellW = 3.0, winW = 0.46, winH = 0.56, groundH = 4.2;
    if (style == 1.0)       { cellW = 1.6; winW = 0.9;  winH = 0.78; floorH = 3.8; }          // glass
    else if (style == 2.0)  { cellW = 1.5; winW = 0.5;  winH = 0.62; floorH = 3.6; }          // Sert concrete
    else if (style == 3.0)  { cellW = 3.4; winW = 0.34; winH = 0.72; floorH = 4.6; groundH = 2.0; } // collegiate gothic
    else if (style == 4.0)  { cellW = 1.7; winW = 0.56; winH = 0.5;  floorH = 3.0; }          // Warren Towers
    else if (style == 5.0)  { cellW = 2.4; winW = 0.62; winH = 0.58; floorH = 3.2; }          // StuVi
    else if (style == 6.0)  { cellW = 1.5; winW = 0.94; winH = 0.86; floorH = 4.4; }          // CDS glass
    else if (style == 7.0)  { cellW = 2.0; winW = 0.92; winH = 0.5;  floorH = 7.0; }          // arena bands
    else if (style == 8.0)  { cellW = 3.2; winW = 0.42; winH = 0.6;  floorH = 4.2; }          // stone
    else if (style == 9.0)  { cellW = 2.6; winW = 0.42; winH = 0.6;  floorH = 3.6; groundH = 2.2; } // brownstone
    else if (style == 10.0) { cellW = 4.0; winW = 0.7;  winH = 0.45; floorH = 4.0; }          // commercial

    vec2 cell = vec2(f.x / cellW, (f.y - groundH) / floorH + 1.0);
    cellId = floor(cell);
    vec2 g = fract(cell);
    vec2 fw = fwidth(cell);
    float aa = max(fw.x, fw.y);
    vec2 d = abs(g - 0.5) - vec2(winW, winH) * 0.5;
    float edge = max(aa, 1e-4);
    float m = (1.0 - smoothstep(-edge, edge, d.x)) * (1.0 - smoothstep(-edge, edge, d.y));
    // fade to average coverage at distance
    float cov = winW * winH;
    m = mix(m, cov, smoothstep(0.25, 0.7, aa));
    // storefront on the ground floor for commercial / glass
    float ground = step(f.y, groundH);
    if (style == 10.0 || style == 1.0 || style == 6.0) m = mix(m, step(0.6, f.y) * step(f.y, groundH - 0.6) * 0.9, ground);
    else m *= (1.0 - ground) + ground * step(0.9, f.y) * step(f.y, groundH - 1.0) * step(abs(g.x - 0.5), 0.2);
    // no windows in the parapet
    m *= step(f.y, topH - 1.0);
    winMask = clamp(m, 0.0, 1.0);

    // floor bands and some AO at street level
    float band = 1.0 - 0.06 * (1.0 - smoothstep(0.0, 0.06, g.y)) * (1.0 - smoothstep(0.25, 0.7, aa));
    float ao = mix(0.72, 1.0, smoothstep(0.0, 5.0, f.y));
    float grain = 0.95 + 0.05 * hash12(floor(vec2(f.x * 4.0, f.y * 8.0)));
    if (style == 1.0 || style == 6.0) grain = 1.0;
    shade = band * ao * mix(1.0, grain, 1.0 - smoothstep(0.1, 0.4, aa));
}
`
