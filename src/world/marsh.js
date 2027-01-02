import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

const E = new THREE.Vector2(0.9863, 0.1648)
const F = new THREE.Vector2(-0.1648, 0.9863)
const YAW = Math.atan2(F.x, F.y)
const toWorld = (u, v) => [E.x * u + F.x * v, E.y * u + F.y * v]
const toLocal = (x, z) => [E.x * x + E.y * z, F.x * x + F.y * z]

const SEAL = [4.72, 10.48]
const SEAL_R = 1.6
const THEO_TOWER = { x: -31.5, z: 11.5, base: 28.2 }
const CAS_TOWER = { x: 40.5, z: 23.2, base: 27.1 }
const ARCADES = [
    { from: [-27.4, -4.2], to: [-1.2, 0.2], depth: 4.4 },
    { from: [15.6, 1.9], to: [40.9, 6.15], depth: 4.4 },
]
const THEO_FOOT = [[-22.5, 0.7], [-23.8, 9.1], [-24.4, 9.5], [-25.4, 15.5], [-28.3, 15.1], [-29.4, 22.4], [-35, 21.5], [-34.9, 21.1], [-40, 20.3], [-40, -1], [-35.6, -0.3], [-35.1, -0.3], [-35, -1.1]]
const THEO_CLIP = -31.2
const TREES = [[-0.6, 7.2], [13.6, 7.0], [-6.5, 3.6], [-14.5, 3.0], [21.5, 3.4], [29.5, 3.0], [-17.0, 35.0], [31.0, 33.5]]

function rectRing(a, b, half) {
    const [ua, va] = toLocal(...a), [ub, vb] = toLocal(...b)
    const v = (va + vb) / 2
    return [[ua, v - half], [ub, v - half], [ub, v + half], [ua, v + half]].map(([u, w]) => toWorld(u, w))
}

function clipHalf(ring, minU) {
    const out = []
    for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length]
        const up = toLocal(...p)[0], uq = toLocal(...q)[0]
        if (up >= minU) out.push(p)
        if ((up >= minU) !== (uq >= minU)) {
            const t = (minU - up) / (uq - up)
            out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])
        }
    }
    return out
}

export const THEO_WING = clipHalf(THEO_FOOT, THEO_CLIP)

export const MARSH_CUTS = [
    ...ARCADES.map(a => ({ ring: rectRing(a.from, a.to, a.depth / 2 + 1.6), ymax: 9, trees: true })),
    { ring: THEO_WING, ymax: 40, trees: true },
    { ring: [[36.0, 5.2], [43.5, 5.2], [43.5, 12.6], [36.0, 12.6]], ymax: 9, trees: false },
    ...TREES.map(([x, z]) => ({ ring: [[x - 3, z - 3], [x + 3, z - 3], [x + 3, z + 3], [x - 3, z + 3]], ymax: -100, trees: true })),
]

function flat(geo) {
    const g = geo.index ? geo.toNonIndexed() : geo
    g.deleteAttribute('uv')
    g.deleteAttribute('normal')
    g.computeVertexNormals()
    return g
}

function box(w, h, d, x, y, z) {
    const g = new THREE.BoxGeometry(w, h, d)
    g.translate(x, y + h / 2, z)
    return flat(g)
}

function pyramid(w, h, x, y, z) {
    const g = new THREE.ConeGeometry(w / Math.SQRT2, h, 4, 1)
    g.rotateY(Math.PI / 4)
    g.translate(x, y + h / 2, z)
    return flat(g)
}

function lancet(w, spring) {
    const s = new THREE.Shape()
    const r = w * 0.8, hw = w / 2, rise = Math.sqrt(r * r - (r - hw) * (r - hw))
    const th = Math.atan2(rise, r - hw)
    s.moveTo(-hw, 0)
    s.lineTo(-hw, spring)
    s.absarc(-hw + r, spring, r, Math.PI, Math.PI - th, true)
    s.absarc(hw - r, spring, r, th, 0, true)
    s.lineTo(hw, 0)
    s.lineTo(-hw, 0)
    return s
}

function placeOnFace(geo, face, half, y, along) {
    const g = geo.clone()
    const m = new THREE.Matrix4()
    const rot = [0, Math.PI / 2, Math.PI, -Math.PI / 2][face]
    g.translate(along, y, half)
    g.applyMatrix4(m.makeRotationY(rot))
    return g
}

function tower(base) {
    const stone = [], dark = []
    const w = 7.8, top = base + 6.6, spireTop = base + 17.6
    const h = top - base
    stone.push(box(w + 0.4, 0.5, w + 0.4, 0, base - 0.1, 0))
    stone.push(box(w - 1.0, h, w - 1.0, 0, base, 0))
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const px = sx * (w / 2 - 0.7), pz = sz * (w / 2 - 0.7)
        stone.push(box(1.4, h - 0.2, 1.4, px, base, pz))
        stone.push(box(1.0, 1.6, 1.0, px, top + 0.2, pz))
        stone.push(pyramid(1.0, 3.2, px, top + 1.8, pz))
    }
    stone.push(box(w + 0.6, 0.75, w + 0.6, 0, top - 0.55, 0))
    stone.push(box(w + 0.2, 0.35, w + 0.2, 0, base + 0.9, 0))
    const opening = new THREE.ShapeGeometry(lancet(1.15, 2.8), 6)
    const sill = box(1.5, 0.22, 0.35, 0, 0, 0.1)
    for (let f = 0; f < 4; f++) for (const a of [-0.9, 0.9]) {
        dark.push(placeOnFace(opening, f, (w - 1.0) / 2 + 0.02, base + 1.45, a))
        stone.push(placeOnFace(sill, f, (w - 1.0) / 2, base + 1.3, a))
    }
    for (let f = 0; f < 4; f++) stone.push(placeOnFace(box(0.28, 4.1, 0.3, 0, 0, 0), f, (w - 1.0) / 2 + 0.1, base + 1.45, 0))
    stone.push(pyramid(w - 0.9, spireTop - top, 0, top + 0.2, 0))
    const luc = mergeGeometries([box(1.3, 1.7, 1.3, 0, 0, 0), pyramid(1.5, 1.2, 0, 1.7, 0)])
    const lucHole = new THREE.ShapeGeometry(lancet(0.6, 0.7), 4)
    for (let f = 0; f < 4; f++) {
        stone.push(placeOnFace(luc, f, (w - 0.9) / 2 - 0.85, top + 2.0, 0))
        dark.push(placeOnFace(lucHole, f, (w - 0.9) / 2 - 0.18, top + 2.15, 0))
    }
    stone.push(box(0.35, 1.4, 0.35, 0, spireTop - 0.3, 0))
    stone.push(pyramid(0.6, 0.8, 0, spireTop + 1.1, 0))
    return { stone: mergeGeometries(stone.map(g => g.index ? g.toNonIndexed() : g)), dark: mergeGeometries(dark.map(g => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n })) }
}

function arcadeWall(L, H, thick) {
    const bays = Math.max(3, Math.round(L / 4.5))
    const pitch = L / bays, w = pitch - 1.35
    const r = w * 0.8, hw = w / 2, rise = Math.sqrt(r * r - (r - hw) * (r - hw)), th = Math.atan2(rise, r - hw)
    const spring = 2.7
    const s = new THREE.Shape()
    s.moveTo(-L / 2, -1)
    for (let i = 0; i < bays; i++) {
        const c = -L / 2 + pitch * (i + 0.5)
        s.lineTo(c - hw, -1)
        s.lineTo(c - hw, spring)
        s.absarc(c - hw + r, spring, r, Math.PI, Math.PI - th, true)
        s.absarc(c + hw - r, spring, r, th, 0, true)
        s.lineTo(c + hw, -1)
    }
    s.lineTo(L / 2, -1)
    s.lineTo(L / 2, H)
    s.lineTo(-L / 2, H)
    s.lineTo(-L / 2, -1)
    const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false, curveSegments: 8 })
    g.translate(0, 0, -thick / 2)
    const piers = []
    for (let i = 0; i <= bays; i++) {
        const x = -L / 2 + pitch * i
        piers.push(box(0.9, spring + 0.6, thick + 0.5, x, -1, 0))
        piers.push(box(1.1, 0.35, thick + 0.7, x, spring - 0.1, 0))
    }
    return { geo: flat(g), piers, spring, pitch, bays }
}

function arcade({ from, to, depth }, heightAt) {
    const [ua, va] = toLocal(...from), [ub, vb] = toLocal(...to)
    const L = ub - ua, um = (ua + ub) / 2, vm = (va + vb) / 2
    const [cx, cz] = toWorld(um, vm)
    const y0 = heightAt(cx, cz) + 0.35
    const H = 6.1, thick = 0.6
    const parts = []
    for (const side of [-1, 1]) {
        const wall = arcadeWall(L, H, thick)
        const g = wall.geo.clone(); g.translate(0, 0, side * (depth / 2 - thick / 2)); parts.push(g)
        for (const p of wall.piers) { const q = p.clone(); q.translate(0, 0, side * (depth / 2 - thick / 2)); parts.push(q) }
    }
    parts.push(box(L, 0.45, depth, 0, H - 0.45, 0))
    parts.push(box(L + 0.2, 0.3, depth + 0.5, 0, H, 0))
    parts.push(box(L, 0.5, depth - 0.2, 0, H + 0.3, 0))
    parts.push(box(L + 0.25, 0.2, depth + 0.3, 0, H + 0.8, 0))
    parts.push(box(L, 0.28, thick + 0.35, 0, 4.9, depth / 2 - thick / 2))
    parts.push(box(L, 0.28, thick + 0.35, 0, 4.9, -(depth / 2 - thick / 2)))
    const floor = new THREE.PlaneGeometry(L, depth - 0.2, Math.ceil(L / 1.5), 3)
    floor.rotateX(-Math.PI / 2)
    const fp = floor.attributes.position, cy = Math.cos(YAW), sy = Math.sin(YAW)
    for (let i = 0; i < fp.count; i++) {
        const lx = fp.getX(i), lz = fp.getZ(i)
        const wx = cx + lx * cy + lz * sy, wz = cz - lx * sy + lz * cy
        fp.setY(i, heightAt(wx, wz) + 0.32 - y0)
    }
    floor.computeVertexNormals()
    const geo = mergeGeometries(parts.map(g => g.index ? g.toNonIndexed() : g))
    return { geo, floor, pos: new THREE.Vector3(cx, y0, cz) }
}

function wing(heightAt) {
    const ring = THEO_WING.map(([x, z]) => toLocal(x, z))
    const shape = new THREE.Shape(ring.map(([u, v]) => new THREE.Vector2(u, -v)))
    const H = 24.6
    const body = new THREE.ExtrudeGeometry(shape, { depth: H + 1.5, bevelEnabled: false })
    body.rotateX(-Math.PI / 2)
    body.translate(0, -1.5, 0)
    const stone = [flat(body)]
    const dark = []
    const faceU = Math.max(...ring.map(p => p[0]))
    const vs = ring.filter(p => p[0] > faceU - 0.8).map(p => p[1])
    const v0 = Math.min(...vs), v1 = Math.max(...vs)
    stone.push(box(faceU - THEO_CLIP, 3.8, 8.2, (faceU + THEO_CLIP) / 2, H - 0.2, 16.5))
    stone.push(box(faceU - THEO_CLIP + 0.5, 0.45, 8.7, (faceU + THEO_CLIP) / 2 + 0.25, H + 3.5, 16.5))
    stone.push(box(0.5, 0.5, v1 - v0 + 0.3, faceU + 0.2, H - 0.5, (v0 + v1) / 2))
    for (const v of [v0 + 0.5, 11.9, 13.1, v1 - 0.5]) {
        stone.push(box(0.9, H - 1.0, 1.0, faceU + 0.3, 0, v))
        stone.push(pyramid(0.9, 1.4, faceU + 0.3, H - 1.0, v))
    }
    const strip = new THREE.ShapeGeometry(lancet(2.4, 15.5), 8)
    strip.rotateY(Math.PI / 2); strip.translate(faceU + 0.03, 4.2, 8.2); dark.push(strip)
    stone.push(box(0.35, 17.5, 0.5, faceU + 0.1, 4.2, 8.2))
    for (let y = 7.5; y < 19; y += 3.6) stone.push(box(0.3, 0.3, 2.5, faceU + 0.1, y, 8.2))
    const door = new THREE.ShapeGeometry(lancet(2.2, 2.2), 8)
    door.rotateY(Math.PI / 2); door.translate(faceU + 0.03, -0.3, 8.2); dark.push(door)
    const win = new THREE.PlaneGeometry(1.5, 2.3)
    for (const v of [16.0]) for (let y = 4.5; y < 22; y += 3.7) {
        const g = win.clone(); g.rotateY(Math.PI / 2); g.translate(faceU + 0.03, y + 1.15, v); dark.push(g)
        stone.push(box(0.35, 0.25, 1.9, faceU + 0.12, y - 0.15, v))
    }
    const southV = Math.max(...ring.map(p => p[1]))
    for (let u = THEO_CLIP + 1.2; u < faceU - 1; u += 3.4) for (let y = 4.5; y < 22; y += 3.7) {
        const sv = ring.filter(p => Math.abs(p[0] - u) < 4).reduce((a, p) => Math.max(a, p[1]), -Infinity)
        if (sv < southV - 0.6) continue
        const g = win.clone(); g.translate(u, y + 1.15, southV + 0.03); dark.push(g)
    }
    const [cx, cz] = toWorld(faceU, 10)
    return { stone: mergeGeometries(stone.map(g => g.index ? g.toNonIndexed() : g)), dark: mergeGeometries(dark.map(g => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n })), y0: heightAt(cx, cz) + 0.35 }
}

function sealTexture(aniso) {
    const N = 2048, c = document.createElement('canvas')
    c.width = c.height = N
    const g = c.getContext('2d'), r = N / 2
    const disc = (rad, fill) => { g.beginPath(); g.arc(r, r, rad, 0, Math.PI * 2); g.fillStyle = fill; g.fill() }
    const ring = (rad, w, stroke) => { g.beginPath(); g.arc(r, r, rad, 0, Math.PI * 2); g.lineWidth = w; g.strokeStyle = stroke; g.stroke() }
    const bronze = g.createRadialGradient(r * 0.9, r * 0.8, r * 0.1, r, r, r)
    bronze.addColorStop(0, '#a88a55'); bronze.addColorStop(1, '#7a6036')
    disc(r, bronze)
    ring(r - 22, 14, '#4a3a22')
    ring(r - 300, 12, '#4a3a22')
    const cream = '#efe3c2'
    const arc = (text, rad, center, upright, size) => {
        g.font = `600 ${size}px Georgia, 'Times New Roman', serif`
        g.fillStyle = cream
        g.textAlign = 'center'; g.textBaseline = 'middle'
        const spacing = size * 0.12
        const widths = [...text].map(ch => g.measureText(ch).width + spacing)
        const total = widths.reduce((a, b) => a + b, 0) - spacing
        let a = center - (upright ? -1 : 1) * total / 2 / rad
        for (let i = 0; i < text.length; i++) {
            const half = widths[i] / 2 / rad
            a += (upright ? -1 : 1) * half
            g.save()
            g.translate(r + Math.cos(a) * rad, r + Math.sin(a) * rad)
            g.rotate(a + (upright ? -Math.PI / 2 : Math.PI / 2))
            g.fillText(text[i], 0, 0)
            g.restore()
            a += (upright ? -1 : 1) * half
        }
    }
    arc('BOSTON UNIVERSITY', r - 162, -Math.PI / 2, false, 178)
    arc('1839', r - 162, Math.PI / 2, true, 178)
    g.fillStyle = cream
    for (const a of [Math.PI * 0.08, Math.PI * 0.92]) {
        g.save(); g.translate(r + Math.cos(a) * (r - 162), r + Math.sin(a) * (r - 162)); g.rotate(a)
        g.beginPath()
        for (let k = 0; k < 10; k++) { const rr = k % 2 ? 18 : 44, t = k * Math.PI / 5 - Math.PI / 2; g.lineTo(Math.cos(t) * rr, Math.sin(t) * rr) }
        g.closePath(); g.fill(); g.restore()
    }
    disc(r - 318, '#9b1c22')
    ring(r - 318, 16, cream)
    ring(r - 360, 6, cream)
    g.fillStyle = cream
    g.font = `700 640px Georgia, 'Times New Roman', serif`
    g.textAlign = 'center'; g.textBaseline = 'alphabetic'
    const m = g.measureText('BU')
    g.fillText('BU', r, r + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = aniso
    t.minFilter = THREE.LinearMipmapLinearFilter
    t.generateMipmaps = true
    return t
}

function pavingMaterial(materials, plazaRing) {
    const base = materials.world('marsh_paving', new THREE.Color('#bba69a'), { set: 'sidewalk', mode: 0, rough: 0.72, sat: 0.55, vary: 0.1, scale: 1.2, norm: 0.55 })
    const m = base.clone()
    const brick = materials.sets.brickPave
    const ring = plazaRing.map(([x, z]) => new THREE.Vector2(...toLocal(x - SEAL[0], z - SEAL[1])))
    while (ring.length < 8) ring.push(ring.at(-1).clone())
    const u = { uSeal: { value: sealTexture(materials.aniso) }, uBrick: { value: brick.map }, uRing: { value: ring.slice(0, 8) }, uRingN: { value: Math.min(8, plazaRing.length) } }
    const prev = base.onBeforeCompile
    m.onBeforeCompile = (sh, r) => {
        prev(sh, r)
        Object.assign(sh.uniforms, u)
        sh.fragmentShader = 'uniform sampler2D uSeal;\nuniform sampler2D uBrick;\nuniform vec2 uRing[8];\nuniform int uRingN;\n' + sh.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
            vec2 sp = vBW.xz - vec2(${SEAL[0].toFixed(2)}, ${SEAL[1].toFixed(2)});
            vec2 q = vec2(dot(sp, vec2(${E.x}, ${E.y})), dot(sp, vec2(${F.x}, ${F.y})));
            float edge = 1e3;
            for (int i = 0; i < 8; i++) {
                if (i >= uRingN) break;
                vec2 a = uRing[i], b = uRing[i + 1 < uRingN ? i + 1 : 0];
                vec2 ab = b - a; float t = clamp(dot(q - a, ab) / dot(ab, ab), 0.0, 1.0);
                edge = min(edge, length(q - a - ab * t));
            }
            float rr = length(q);
            float ang = atan(q.y, q.x);
            float sector = 6.2831853 / 12.0;
            float spokeA = abs(mod(ang + sector * 0.5, sector) - sector * 0.5) * rr;
            float bandW = 0.55;
            float spoke = step(spokeA, bandW) * step(3.4, rr);
            float ring1 = step(abs(rr - 3.0), 0.45);
            float ring2 = step(abs(rr - 11.5), 0.6);
            float ring3 = step(abs(rr - 21.0), 0.6);
            float border = step(edge, 1.6);
            float inner = step(abs(edge - 2.6), 0.18);
            float isBrick = max(max(spoke, max(ring2, ring3)), border) * (1.0 - step(rr, 2.55));
            ring1 *= step(${(SEAL_R + 0.2).toFixed(2)}, rr);
            float grey = max(ring1, inner) * (1.0 - isBrick);
            vec2 sg = fract(q / 1.25);
            float joint = 1.0 - step(0.025, min(min(sg.x, 1.0 - sg.x), min(sg.y, 1.0 - sg.y)));
            vec2 cell = floor(q / 1.25);
            float tone = 0.93 + 0.12 * bHash(cell);
            vec3 gran = diffuseColor.rgb * tone * (1.0 - 0.22 * joint);
            vec2 bq = abs(spokeA) < bandW && border < 0.5 && ring2 + ring3 < 0.5 ? vec2(rr, spokeA) : q;
            vec3 br = texture2D(uBrick, bq / 1.92).rgb;
            float brl = dot(br, vec3(0.2126, 0.7152, 0.0722));
            br = mix(vec3(brl), br, 1.15) * vec3(1.18, 0.82, 0.74);
            vec3 col = mix(gran, br, isBrick);
            col = mix(col, vec3(0.34, 0.33, 0.33) * (0.9 + 0.2 * bHash(cell + 3.0)), grey);
            float sealIn = 1.0 - smoothstep(${SEAL_R.toFixed(2)} - fwidth(rr), ${SEAL_R.toFixed(2)}, rr);
            vec2 suv = vec2(0.5 + q.x / ${(2 * SEAL_R).toFixed(2)}, 0.5 - q.y / ${(2 * SEAL_R).toFixed(2)});
            vec3 sealC = texture2D(uSeal, suv).rgb;
            float rim = smoothstep(${SEAL_R.toFixed(2)}, ${(SEAL_R + 0.02).toFixed(2)}, rr) * (1.0 - smoothstep(${(SEAL_R + 0.14).toFixed(2)}, ${(SEAL_R + 0.16).toFixed(2)}, rr));
            col = mix(col, vec3(0.2, 0.18, 0.16), rim);
            col = mix(col, sealC, sealIn);
            diffuseColor.rgb = col;
            roughnessFactor = mix(mix(roughnessFactor, 0.88, isBrick), 0.42, sealIn);`)
    }
    m.customProgramCacheKey = () => 'marshPaving'
    m.name = 'marsh_paving'
    return m
}

function treeKit(streamer) {
    for (const t of streamer.tiles) {
        if (!t.trees?.length) continue
        const trunk = t.trees.find(o => /treeA_1$/.test(o.name)), leaf = t.trees.find(o => /treeA_2$/.test(o.name))
        if (trunk && leaf) return { trunk, leaf }
    }
    return null
}

export function buildMarsh({ heightAt, materials, plazas, streamer, plazaRing }) {
    const group = new THREE.Group()
    group.name = 'marsh'
    const limestone = materials.world('b2_limestone', new THREE.Color('#c9bea6'), materials.rule('b2_limestone'))
    const glass = new THREE.MeshStandardMaterial({ color: '#24332f', roughness: 0.25, metalness: 0.4, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
    const granite = materials.world('plaza_edge', new THREE.Color('#8f8a84'), { set: 'granite', mode: 1, rough: 0.7, sat: 0.3, vary: 0.08, scale: 0.6 })
    const add = (geo, mat, pos, shadow = true) => {
        const m = new THREE.Mesh(geo, mat)
        m.position.copy(pos)
        m.rotation.y = YAW
        m.castShadow = shadow
        m.receiveShadow = true
        group.add(m)
        return m
    }
    for (const m of [limestone, glass, granite]) streamer.fadeFoliage(m, 'solid')
    for (const t of [THEO_TOWER, CAS_TOWER]) {
        const tw = tower(t.base)
        const p = new THREE.Vector3(t.x, 0, t.z)
        add(tw.stone, limestone, p)
        add(tw.dark, glass, p, false)
    }
    const w = wing(heightAt)
    add(w.stone, limestone, new THREE.Vector3(0, w.y0, 0))
    add(w.dark, glass, new THREE.Vector3(0, w.y0, 0), false)
    for (const a of ARCADES) {
        const ar = arcade(a, heightAt)
        add(ar.geo, limestone, ar.pos)
        add(ar.floor, granite, ar.pos, false)
    }

    if (plazas?.group?.children[0]) plazas.group.children[0].material = pavingMaterial(materials, plazaRing)

    const kit = treeKit(streamer)
    if (kit) {
        kit.leaf.geometry.computeBoundingBox()
        const lb = kit.leaf.geometry.boundingBox
        const trunk = new THREE.InstancedMesh(kit.trunk.geometry, kit.trunk.material, TREES.length)
        const leaf = new THREE.InstancedMesh(kit.leaf.geometry, kit.leaf.material, TREES.length)
        const stemGeo = new THREE.CylinderGeometry(0.2, 0.32, 1, 8)
        stemGeo.translate(0, 0.5, 0)
        const stems = new THREE.InstancedMesh(stemGeo, kit.trunk.material, TREES.length)
        const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0)
        TREES.forEach(([x, z], i) => {
            const crown = 8.0 + ((i * 7) % 5) * 0.5, clear = 3.0 + (i % 3) * 0.3
            const s = crown / (lb.max.y - lb.min.y)
            const y = (plazas?.heightIn(x, z) ?? heightAt(x, z) + 0.3) - 0.1
            const lift = y + clear - lb.min.y * s
            q.setFromAxisAngle(Y, i * 2.1)
            m4.compose(new THREE.Vector3(x, lift, z), q, new THREE.Vector3(s * 0.85, s, s * 0.85))
            trunk.setMatrixAt(i, m4); leaf.setMatrixAt(i, m4)
            m4.compose(new THREE.Vector3(x, y - 0.2, z), q.identity(), new THREE.Vector3(1, clear + 1.5, 1))
            stems.setMatrixAt(i, m4)
            const bed = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.3, 0.35, 20), granite)
            bed.position.set(x, y, z)
            bed.receiveShadow = true
            bed.userData.kind = 'bed'
            group.add(bed)
        })
        for (const im of [trunk, leaf, stems]) { im.castShadow = true; im.receiveShadow = true; im.userData.kind = 'trees'; im.computeBoundingSphere(); group.add(im) }
        streamer.addTrunks(TREES.map(([x, z]) => { const y = (plazas?.heightIn(x, z) ?? heightAt(x, z) + 0.3) - 0.1; return { x, z, r: 0.36, y0: y - 0.5, y1: y + 4 } }))
    }
    return { group }
}
