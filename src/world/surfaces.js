import * as THREE from 'three'
import { pairs, pointInRing, ringArea } from '../lib/geo.js'

const LIFT_LOT = 0.2, LIFT_PITCH = 0.2

function principal(ring) {
    let best = 0, ang = 0
    for (let i = 0; i < ring.length; i++) {
        const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length]
        const l = Math.hypot(bx - ax, bz - az)
        if (l > best) { best = l; ang = Math.atan2(bz - az, bx - ax) }
    }
    const c = Math.cos(ang), s = Math.sin(ang)
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
    for (const [x, z] of ring) { const u = x * c + z * s, v = -x * s + z * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v) }
    return { c, s, u0, u1, v0, v1 }
}

function drape(ring, heightAt, lift, step, extra) {
    const tris = THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, z)), [])
    const pos = [], idx = [], att = []
    const emit = (a, b, c, depth) => {
        const ab = Math.hypot(a[0] - b[0], a[1] - b[1]), bc = Math.hypot(b[0] - c[0], b[1] - c[1]), ca = Math.hypot(c[0] - a[0], c[1] - a[1])
        const m = Math.max(ab, bc, ca)
        if (m > step && depth < 14) {
            if (m === ab) { const d = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; emit(a, d, c, depth + 1); emit(d, b, c, depth + 1) }
            else if (m === bc) { const d = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2]; emit(a, b, d, depth + 1); emit(a, d, c, depth + 1) }
            else { const d = [(c[0] + a[0]) / 2, (c[1] + a[1]) / 2]; emit(a, b, d, depth + 1); emit(d, b, c, depth + 1) }
            return
        }
        for (const v of [a, c, b]) { idx.push(pos.length / 3); pos.push(v[0], heightAt(v[0], v[1]) + lift, v[1]); att.push(...extra) }
    }
    for (const [i, j, k] of tris) emit(ring[i], ring[j], ring[k], 0)
    return { pos, idx, att }
}

function merge(list, attName, size) {
    const pos = [], idx = [], att = []
    for (const m of list) {
        const base = pos.length / 3
        pos.push(...m.pos); att.push(...m.att)
        for (const i of m.idx) idx.push(i + base)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute(attName, new THREE.Float32BufferAttribute(att, size))
    g.setIndex(idx)
    g.computeVertexNormals()
    return g
}

function patch(mat, key, vertex, fragment, attrs) {
    const prev = mat.onBeforeCompile
    mat.onBeforeCompile = (sh, r) => {
        prev?.call(mat, sh, r)
        sh.vertexShader = attrs + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n' + vertex)
        sh.fragmentShader = fragment[0] + sh.fragmentShader.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + fragment[1])
    }
    mat.customProgramCacheKey = () => key
    mat.polygonOffset = true
    mat.polygonOffsetFactor = -2
    mat.polygonOffsetUnits = -2
    return mat
}

const SPORT = { soccer: 0, american_football: 0, lacrosse: 0, rugby: 0, field_hockey: 1, multi: 1, tennis: 2, basketball: 3, baseball: 4, softball: 4, athletics: 5, running: 5, stadium: 5 }

export function buildSurfaces({ data, heightAt, materials, records, parked, models }) {
    const group = new THREE.Group()
    group.name = 'surfaces'
    const inBuilding = (x, z) => records.some(r => !r.hidden && x > r.bb.minX && x < r.bb.maxX && z > r.bb.minZ && z < r.bb.maxZ && pointInRing(x, z, r.ring))
    const lots = []
    const stats = { lots: 0, cars: 0, pitches: 0 }
    for (const p of data.parking) {
        const ring = pairs(p.o)
        if (ring.length > 3 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) ring.pop()
        const area = Math.abs(ringArea(ring))
        if (area < 150) continue
        let cx = 0, cz = 0
        for (const [x, z] of ring) { cx += x; cz += z }
        cx /= ring.length; cz /= ring.length
        if (inBuilding(cx, cz)) continue
        const pr = principal(ring)
        lots.push(drape(ring, heightAt, LIFT_LOT, 4, [pr.c, pr.s, pr.u0, pr.v0]))
        stats.lots++
        let k = 0
        for (let v = pr.v0 + 3.2; v < pr.v1 - 2.5; v += 18) for (const [off, face] of [[0, 1], [12.6, -1]]) {
            const vv = v + off
            if (vv > pr.v1 - 2.8) continue
            for (let u = pr.u0 + 2.6; u < pr.u1 - 1.3; u += 2.6) {
                const uu = u - 1.3
                const x = uu * pr.c - vv * pr.s, z = uu * pr.s + vv * pr.c
                let ok = true
                for (const [du, dv] of [[1, 2.3], [-1, 2.3], [1, -2.3], [-1, -2.3]]) {
                    if (!pointInRing(x + du * pr.c - dv * pr.s, z + du * pr.s + dv * pr.c, ring)) { ok = false; break }
                }
                k++
                if (!ok || hash(k * 7.7 + cx) < 0.22) continue
                const yaw = Math.atan2(-pr.c * face, -pr.s * face) + (hash(k + cz) - 0.5) * 0.06
                parked.push({ model: Math.floor(hash(k * 3.3 + cz) * models), color: PAINTS[Math.floor(hash(k * 1.9 + cx) * PAINTS.length)], pos: new THREE.Vector3(x, heightAt(x, z) + LIFT_LOT + 0.125, z), yaw })
                stats.cars++
            }
        }
    }
    if (lots.length) {
        const mat = materials.world('lot_asphalt', new THREE.Color('#5c5d5f'), { set: 'asphalt', mode: 0, rough: 0.9, sat: 0.4, vary: 0.2, norm: 0.8 }).clone()
        const base = materials.world('lot_asphalt', new THREE.Color('#5c5d5f'), { set: 'asphalt', mode: 0, rough: 0.9, sat: 0.4, vary: 0.2, norm: 0.8 })
        mat.onBeforeCompile = base.onBeforeCompile
        patch(mat, 'lotAsphalt', 'vLot = aLot; vLW = (modelMatrix * vec4(transformed, 1.0)).xz;', [
            'varying vec4 vLot;\nvarying vec2 vLW;\n',
            `{
                float lu = vLW.x * vLot.x + vLW.y * vLot.y - vLot.z;
                float lv = -vLW.x * vLot.y + vLW.y * vLot.x - vLot.w;
                float pv = mod(lv - 0.7, 18.0);
                float inStall = step(pv, 5.5) + step(12.6, pv) * step(pv, 18.1);
                float line = (1.0 - smoothstep(0.05, 0.08, 1.3 - abs(mod(lu, 2.6) - 1.3))) * inStall;
                float endLine = 1.0 - smoothstep(0.05, 0.08, min(abs(pv - 5.5), abs(pv - 12.6)));
                float paint = clamp(line + endLine * 0.9, 0.0, 1.0);
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.82, 0.78), paint * 0.85);
            }`,
        ], 'attribute vec4 aLot;\nvarying vec4 vLot;\nvarying vec2 vLW;\n')
        const mesh = new THREE.Mesh(merge(lots, 'aLot', 4), mat)
        mesh.receiveShadow = true
        mesh.userData.kind = 'ground'
        group.add(mesh)
    }
    const fields = []
    const order = data.pitches.slice().sort((a, b) => (a.t === 'stadium' ? -1 : 0) - (b.t === 'stadium' ? -1 : 0))
    for (const p of order) {
        const ring = pairs(p.o)
        if (ring.length > 3 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) ring.pop()
        if (Math.abs(ringArea(ring)) < 100) continue
        const sp = (p.sp || p.t || '').split(';')[0]
        const kind = SPORT[sp] ?? SPORT[p.t] ?? 0
        const pr = principal(ring)
        const lift = LIFT_PITCH + (p.t === 'stadium' ? 0 : 0.03)
        fields.push(drape(ring, heightAt, lift, 4, [pr.c, pr.s, (pr.u0 + pr.u1) / 2, (pr.v0 + pr.v1) / 2, (pr.u1 - pr.u0) / 2, (pr.v1 - pr.v0) / 2, kind, 0]))
        stats.pitches++
    }
    if (fields.length) {
        const pos = [], idx = [], a = [], b = []
        for (const f of fields) {
            const base = pos.length / 3
            pos.push(...f.pos)
            for (let i = 0; i < f.att.length; i += 8) { a.push(f.att[i], f.att[i + 1], f.att[i + 2], f.att[i + 3]); b.push(f.att[i + 4], f.att[i + 5], f.att[i + 6], f.att[i + 7]) }
            for (const i of f.idx) idx.push(i + base)
        }
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
        g.setAttribute('aFa', new THREE.Float32BufferAttribute(a, 4))
        g.setAttribute('aFb', new THREE.Float32BufferAttribute(b, 4))
        g.setIndex(idx)
        g.computeVertexNormals()
        const base = materials.world('pitch_turf', new THREE.Color('#3f7a35'), { set: 'grass', mode: 0, rough: 0.95, sat: 0.6, vary: 0.08, norm: 0.4, scale: 0.6 })
        const mat = base.clone()
        mat.onBeforeCompile = base.onBeforeCompile
        patch(mat, 'pitchTurf', 'vFa = aFa; vFb = aFb; vFW = (modelMatrix * vec4(transformed, 1.0)).xz;', [
            'varying vec4 vFa;\nvarying vec4 vFb;\nvarying vec2 vFW;\n',
            `{
                float fu = vFW.x * vFa.x + vFW.y * vFa.y - vFa.z;
                float fv = -vFW.x * vFa.y + vFW.y * vFa.x - vFa.w;
                vec2 hs = vFb.xy;
                int kind = int(vFb.z + 0.5);
                float tex = dot(diffuseColor.rgb, vec3(0.333));
                vec3 base = vec3(0.13, 0.3, 0.11);
                if (kind == 1) base = vec3(0.08, 0.32, 0.33);
                if (kind == 2) base = vec3(0.16, 0.34, 0.5);
                if (kind == 3) base = vec3(0.42, 0.42, 0.44);
                if (kind == 5) base = vec3(0.42, 0.13, 0.09);
                float inset = kind == 0 || kind == 1 ? 3.0 : kind == 5 ? 0.0 : 1.0;
                vec2 e = hs - vec2(inset) - abs(vec2(fu, fv));
                float lw = kind == 2 || kind == 3 ? 0.05 : 0.07;
                float edge = (1.0 - smoothstep(lw, lw + 0.03, abs(min(e.x, e.y)))) * step(0.0, min(e.x, e.y) + lw + 0.05);
                float field = step(0.0, min(e.x, e.y));
                float mid = (1.0 - smoothstep(lw, lw + 0.03, abs(fu))) * field;
                float circ = (1.0 - smoothstep(lw, lw + 0.03, abs(length(vec2(fu, fv)) - min(9.15, hs.y * 0.3)))) * field;
                float stripes = step(0.5, fract((fu + hs.x) / 9.14 * 0.5));
                vec3 col = base * (0.86 + 0.28 * tex);
                if (kind <= 1) col *= 0.93 + 0.1 * stripes * field;
                if (kind == 4) { float r = length(vec2(fu, fv) + vec2(hs.x * 0.35, hs.y * 0.35)); col = mix(col, vec3(0.55, 0.38, 0.24), (1.0 - smoothstep(14.0, 14.5, r)) * step(8.0, r)); }
                float lines = kind == 5 ? 0.0 : edge;
                if (kind <= 1) lines = max(lines, max(mid, circ));
                if (kind == 5) { float lane = abs(fract(min(e.x, e.y) / 1.22) - 0.5); lines = (1.0 - smoothstep(0.02, 0.04, abs(lane - 0.5) * 1.22)) * step(0.0, min(e.x, e.y)) * step(min(e.x, e.y), 8.5) * 0.8; }
                diffuseColor.rgb = mix(col, vec3(0.92), lines);
            }`,
        ], 'attribute vec4 aFa;\nattribute vec4 aFb;\nvarying vec4 vFa;\nvarying vec4 vFb;\nvarying vec2 vFW;\n')
        const mesh = new THREE.Mesh(g, mat)
        mesh.receiveShadow = true
        mesh.userData.kind = 'ground'
        group.add(mesh)
    }
    return { group, stats }
}

const PAINTS = ['#f2f2f0', '#18191b', '#7e8186', '#b9bcc0', '#6e1b1b', '#1d3557', '#2e4a33', '#c8b28a', '#b3261e', '#e4e4e2', '#3b3f45', '#5a6b7d']
function hash(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x) }
