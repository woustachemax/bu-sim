import * as THREE from 'three'
import { pairs, pointInRing, pushRibbon, offsetPolyline, cumulative, rand, bbox } from '../lib/geo.js'

const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link'])
const MINOR = new Set(['residential', 'unclassified', 'living_street', 'service', 'busway', 'construction', 'track'])
const PATH = new Set(['footway', 'path', 'cycleway', 'steps', 'pedestrian'])

function shapeMesh(polys, y, material, { receiveShadow = true } = {}) {
    const shapes = []
    for (const p of polys) {
        const outer = pairs(p.o)
        if (outer.length < 4) continue
        const shape = new THREE.Shape(outer.map(([x, z]) => new THREE.Vector2(x, -z)))
        for (const h of p.hl || []) {
            const hr = pairs(h)
            if (hr.length >= 4) shape.holes.push(new THREE.Path(hr.map(([x, z]) => new THREE.Vector2(x, -z))))
        }
        shapes.push(shape)
    }
    const geo = new THREE.ShapeGeometry(shapes)
    geo.rotateX(-Math.PI / 2) // shape (x, -z) in XY -> XZ plane facing up
    geo.translate(0, y, 0)
    const mesh = new THREE.Mesh(geo, material)
    mesh.receiveShadow = receiveShadow
    return mesh
}

function layered(color, layer, extra = {}) {
    return new THREE.MeshStandardMaterial({
        color, roughness: 0.95, metalness: 0,
        polygonOffset: true, polygonOffsetFactor: -layer, polygonOffsetUnits: -layer * 4,
        ...extra,
    })
}

export function buildGround(data, scene) {
    const group = new THREE.Group()
    group.name = 'ground'

    // ---------------------------------------------------------------- base
    const groundMat = new THREE.MeshStandardMaterial({ color: '#7f8274', roughness: 1 })
    const groundGeo = new THREE.PlaneGeometry(30000, 30000)
    groundGeo.rotateX(-Math.PI / 2)
    const ground = new THREE.Mesh(groundGeo, groundMat)
    ground.receiveShadow = true
    ground.name = 'groundPlane'
    group.add(ground)

    // a lighter "urban fabric" plate under the mapped area (sidewalks, lots, yards)
    const b = data.bound
    const plateGeo = new THREE.PlaneGeometry(b.xmax - b.xmin + 400, b.zmax - b.zmin + 400)
    plateGeo.rotateX(-Math.PI / 2)
    plateGeo.translate((b.xmin + b.xmax) / 2, 0.01, (b.zmin + b.zmax) / 2)
    const plate = new THREE.Mesh(plateGeo, layered('#8e8c84', 0.5))
    plate.receiveShadow = true
    group.add(plate)

    // ---------------------------------------------------------------- water
    const waterRings = data.water.map(w => pairs(w.o))
    const inWater = (x, z) => waterRings.some(r => pointInRing(x, z, r))

    // --------------------------------------------------------- green & lots
    group.add(shapeMesh(data.green, 0.03, layered('#5e7d45', 1)))
    group.add(shapeMesh(data.parking, 0.03, layered('#6f6e6b', 1)))
    const pitchColor = (p) => {
        if (p.t === 'track' || p.sp === 'running' || p.sp === 'athletics') return '#a2463a'
        if (p.sp === 'tennis') return '#3f7d62'
        if (p.sp === 'basketball') return '#a07c55'
        if (p.sp === 'baseball' || p.sp === 'softball') return '#5f8a3e'
        if (p.t === 'stadium') return '#5c7c47'
        return '#4f8a3c'
    }
    const byColor = {}
    for (const p of data.pitches) (byColor[pitchColor(p)] ||= []).push(p)
    Object.entries(byColor).forEach(([c, polys]) => group.add(shapeMesh(polys, 0.05, layered(c, 2))))

    // ---------------------------------------------------------------- roads
    const sidewalkPos = [], pathPos = [], minorPos = [], majorPos = [], markPos = []
    const bridgeDeck = [], bridgeSide = [], piers = []
    const roadPaths = [] // for traffic

    for (const r of data.roads) {
        const pts = pairs(r.p)
        if (pts.length < 2 || r.a) continue
        const isBridge = r.b && pts.some(([x, z]) => inWater(x, z))
        let ys = pts.map(() => 0)
        if (isBridge) {
            const cum = cumulative(pts)
            const L = cum.at(-1)
            const H = r.t === 'footway' || r.t === 'cycleway' || r.t === 'path' ? 5 : 7.5
            const ramp = Math.min(45, L / 3)
            ys = cum.map(s => H * Math.min(1, s / ramp, (L - s) / ramp))
        }
        const yOf = (base) => (i) => base + ys[i]

        if (PATH.has(r.t)) {
            pushRibbon(isBridge ? bridgeDeck : pathPos, null, pts, r.w, yOf(0.07))
        } else {
            const major = MAJOR.has(r.t)
            const target = isBridge ? bridgeDeck : major ? majorPos : minorPos
            if (!isBridge && r.t !== 'service' && !r.t.includes('motorway')) pushRibbon(sidewalkPos, null, pts, r.w + 5.5, yOf(0.055))
            pushRibbon(target, null, pts, r.w, yOf(0.09))
            // lane markings on bigger roads (dashed centre line for two-way roads)
            if (major && !r.ow && r.w >= 8 && !isBridge) {
                const cum = cumulative(pts)
                for (let s = 0; s < cum.at(-1) - 3; s += 9) {
                    const seg = slice(pts, cum, s, s + 3)
                    if (seg.length >= 2) pushRibbon(markPos, null, seg, 0.15, () => 0.1)
                }
            }
            if (MAJOR.has(r.t) || r.t === 'residential' || r.t === 'unclassified') {
                roadPaths.push({ pts, ys, oneway: !!r.ow, w: r.w, t: r.t, name: r.n })
            }
        }

        if (isBridge) {
            // deck edges + railings and piers
            const w = r.w + (PATH.has(r.t) ? 0.6 : 2)
            for (const side of [-1, 1]) {
                const edge = offsetPolyline(pts, (w / 2) * side)
                for (let i = 0; i < edge.length - 1; i++) {
                    const a = edge[i], c = edge[i + 1]
                    const ya = ys[i] + 0.09, yc = ys[i + 1] + 0.09
                    quad(bridgeSide, [a[0], ya - 1.4, a[1]], [c[0], yc - 1.4, c[1]], [c[0], yc + 1.1, c[1]], [a[0], ya + 1.1, a[1]])
                }
            }
            pushRibbon(bridgeDeck, null, pts, w, (i) => ys[i] - 1.35) // underside (faces up, seen from above only, fine)
            const cum = cumulative(pts)
            for (let s = 20; s < cum.at(-1) - 10; s += 38) {
                const [x, z] = at(pts, cum, s)
                if (inWater(x, z)) piers.push([x, z, ys[idxAt(cum, s)]])
            }
        }
    }

    const addRibbonMesh = (arr, mat, name) => {
        if (!arr.length) return
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3))
        g.computeVertexNormals()
        const m = new THREE.Mesh(g, mat)
        m.receiveShadow = true
        m.name = name
        group.add(m)
        return m
    }
    addRibbonMesh(sidewalkPos, layered('#a9a59c', 3), 'sidewalks')
    addRibbonMesh(pathPos, layered('#b3ab9c', 4), 'paths')
    addRibbonMesh(minorPos, layered('#4a4b4d', 5), 'minorRoads')
    addRibbonMesh(majorPos, layered('#3c3d40', 6), 'majorRoads')
    addRibbonMesh(markPos, layered('#d8d3c4', 7, { roughness: 0.6 }), 'markings')
    const deck = addRibbonMesh(bridgeDeck, new THREE.MeshStandardMaterial({ color: '#595a5c', roughness: 0.9, side: THREE.DoubleSide }), 'bridgeDeck')
    if (deck) deck.castShadow = true
    const sides = addRibbonMesh(bridgeSide, new THREE.MeshStandardMaterial({ color: '#8a8478', roughness: 0.85, side: THREE.DoubleSide }), 'bridgeSides')
    if (sides) sides.castShadow = true
    if (piers.length) {
        const pg = new THREE.CylinderGeometry(1.6, 2, 1, 10)
        pg.translate(0, 0.5, 0)
        const pm = new THREE.InstancedMesh(pg, new THREE.MeshStandardMaterial({ color: '#8d877b', roughness: 0.9 }), piers.length)
        const m4 = new THREE.Matrix4()
        piers.forEach(([x, z, y], i) => {
            m4.makeScale(1, Math.max(1, y - 1.2), 1).setPosition(x, -0.5, z)
            pm.setMatrixAt(i, m4)
        })
        pm.castShadow = true
        group.add(pm)
    }

    // ---------------------------------------------------------------- rails
    const ballast = [], steel = []
    const trainPaths = []
    for (const r of data.rails) {
        const pts = pairs(r.p)
        if (pts.length < 2) continue
        const bridge = r.b && pts.some(([x, z]) => inWater(x, z))
        const y = bridge ? 2.5 : 0
        pushRibbon(ballast, null, pts, r.t === 'rail' ? 3.6 : 3.0, () => y + 0.1)
        for (const off of [-0.72, 0.72]) pushRibbon(steel, null, offsetPolyline(pts, off), 0.12, () => y + 0.22)
        if (r.t === 'light_rail' && /Green Line/.test(r.n || '')) trainPaths.push(pts)
    }
    addRibbonMesh(ballast, layered('#6b6359', 6), 'ballast')
    addRibbonMesh(steel, layered('#b9bcc0', 8, { metalness: 0.8, roughness: 0.35 }), 'rails')

    return { group, inWater, waterRings, roadPaths, trainPaths: chainPaths(trainPaths) }
}

// ----------------------------------------------------------------- helpers
function quad(arr, a, b, c, d) {
    arr.push(...a, ...b, ...c, ...a, ...c, ...d)
}

function idxAt(cum, s) {
    let i = 0
    while (i < cum.length - 1 && cum[i + 1] < s) i++
    return i
}

function at(pts, cum, s) {
    const i = idxAt(cum, s)
    const j = Math.min(i + 1, pts.length - 1)
    const t = (s - cum[i]) / ((cum[j] - cum[i]) || 1)
    return [pts[i][0] + (pts[j][0] - pts[i][0]) * t, pts[i][1] + (pts[j][1] - pts[i][1]) * t]
}

function slice(pts, cum, s0, s1) {
    const out = [at(pts, cum, s0)]
    for (let i = 0; i < pts.length; i++) if (cum[i] > s0 && cum[i] < s1) out.push(pts[i])
    out.push(at(pts, cum, s1))
    return out
}

/** Join polylines that share endpoints into longer chains. */
export function chainPaths(lines) {
    const key = ([x, z]) => `${Math.round(x * 2)}:${Math.round(z * 2)}`
    const segs = lines.map(l => l.slice())
    const chains = []
    while (segs.length) {
        let chain = segs.pop()
        let grew = true
        while (grew) {
            grew = false
            for (let i = 0; i < segs.length; i++) {
                const s = segs[i]
                if (key(s[0]) === key(chain.at(-1))) chain = chain.concat(s.slice(1))
                else if (key(s.at(-1)) === key(chain[0])) chain = s.concat(chain.slice(1))
                else continue
                segs.splice(i, 1)
                grew = true
                break
            }
        }
        chains.push(chain)
    }
    return chains
}

export { bbox, rand }
