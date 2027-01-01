import * as THREE from 'three'
import { pairs, pointInRing, ringArea, bbox, rand } from '../lib/geo.js'

export function buildTrees(data, { buildingRecords, inWater }) {
    const spots = data.trees.map(([x, z]) => [x, z])

    // fill parks / lawns with trees at a density that reads as Boston's leafy greens
    let seed = 1
    for (const g of data.green) {
        const ring = pairs(g.o)
        const area = Math.abs(ringArea(ring))
        if (area < 150) continue
        const n = Math.min(400, Math.floor(area / 320))
        const bb = bbox(ring)
        let placed = 0, tries = 0
        while (placed < n && tries < n * 6) {
            tries++
            const x = bb.minX + rand(seed++) * (bb.maxX - bb.minX)
            const z = bb.minZ + rand(seed++) * (bb.maxZ - bb.minZ)
            if (!pointInRing(x, z, ring)) continue
            if (inWater(x, z)) continue
            spots.push([x, z])
            placed++
        }
    }

    // drop trees that would sit inside a building footprint
    const grid = new Map()
    const cell = 40
    for (const r of buildingRecords) {
        if (r.hidden) continue
        for (let gx = Math.floor(r.bb.minX / cell); gx <= Math.floor(r.bb.maxX / cell); gx++)
            for (let gz = Math.floor(r.bb.minZ / cell); gz <= Math.floor(r.bb.maxZ / cell); gz++) {
                const k = gx + ':' + gz
                if (!grid.has(k)) grid.set(k, [])
                grid.get(k).push(r)
            }
    }
    const blocked = (x, z) => {
        const list = grid.get(Math.floor(x / cell) + ':' + Math.floor(z / cell)) || []
        return list.some(r => x > r.bb.minX - 1 && x < r.bb.maxX + 1 && z > r.bb.minZ - 1 && z < r.bb.maxZ + 1 && pointInRing(x, z, r.ring))
    }
    const final = spots.filter(([x, z]) => !blocked(x, z))

    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1, 6)
    trunkGeo.translate(0, 0.5, 0)
    const canopyGeo = new THREE.IcosahedronGeometry(1, 1)
    // lumpy canopy
    const p = canopyGeo.attributes.position
    for (let i = 0; i < p.count; i++) {
        const v = new THREE.Vector3().fromBufferAttribute(p, i)
        const k = 1 + (rand(Math.round(v.x * 100) * 7 + Math.round(v.y * 100) * 13 + Math.round(v.z * 100)) - 0.5) * 0.35
        v.multiplyScalar(k)
        p.setXYZ(i, v.x, v.y * 0.85, v.z)
    }
    canopyGeo.computeVertexNormals()

    const trunkMat = new THREE.MeshStandardMaterial({ color: '#4a3b2e', roughness: 1 })
    const canopyMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, flatShading: true })
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, final.length)
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, final.length)
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const c = new THREE.Color()
    const greens = ['#4d6e34', '#5a7a3a', '#3f6330', '#66843f', '#577435', '#6f8a45']
    final.forEach(([x, z], i) => {
        const s = 0.75 + rand(i * 3.1) * 0.6
        const h = 3.2 * s
        m.compose(new THREE.Vector3(x, 0, z), q.identity(), new THREE.Vector3(s, h, s))
        trunks.setMatrixAt(i, m)
        const r = 3.2 * s
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand(i) * 6.28)
        m.compose(new THREE.Vector3(x, h + r * 0.7, z), q, new THREE.Vector3(r, r * 1.05, r))
        canopies.setMatrixAt(i, m)
        c.set(greens[i % greens.length]).offsetHSL((rand(i * 7) - 0.5) * 0.03, 0, (rand(i * 11) - 0.5) * 0.08)
        canopies.setColorAt(i, c)
    })
    for (const im of [trunks, canopies]) {
        im.castShadow = true
        im.receiveShadow = true
        im.instanceMatrix.needsUpdate = true
    }
    const group = new THREE.Group()
    group.name = 'trees'
    group.add(trunks, canopies)
    return { group, canopyMat, count: final.length }
}
