import * as THREE from 'three'
import { pointInRing } from '../lib/geo.js'

export async function buildPlazas({ heightAt, materials, lift = 0.42 }) {
    const data = await (await fetch('/data/plazas.json')).json()
    const group = new THREE.Group()
    group.name = 'plazas'
    const rings = []
    const mat = materials.world('plaza_granite', new THREE.Color('#ab978c'), { set: 'sidewalk', mode: 0, rough: 0.78, sat: 0.7, vary: 0.14, scale: 1.5, norm: 0.8 })
    const edgeMat = materials.world('plaza_edge', new THREE.Color('#8f8a84'), { set: 'granite', mode: 1, rough: 0.7, sat: 0.3, vary: 0.08, scale: 0.6 })
    for (const ring of Object.values(data)) {
        const pts = ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring
        rings.push(pts)
        const flat = pts.flat()
        let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
        for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z) }
        const step = 1.5
        const pos = [], idx = []
        const nx = Math.ceil((x1 - x0) / step) + 1, nz = Math.ceil((z1 - z0) / step) + 1
        const vid = new Int32Array(nx * nz).fill(-1)
        const inside = (x, z) => pointInRing(x, z, pts)
        for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
            const x = x0 + i * step, z = z0 + k * step
            vid[k * nx + i] = pos.length / 3
            pos.push(x, heightAt(x, z) + lift, z)
        }
        for (let k = 0; k < nz - 1; k++) for (let i = 0; i < nx - 1; i++) {
            const a = k * nx + i, b = a + 1, c = a + nx, d = c + 1
            const cx = x0 + (i + 0.5) * step, cz = z0 + (k + 0.5) * step
            if (!inside(cx, cz)) continue
            idx.push(vid[a], vid[c], vid[b], vid[b], vid[c], vid[d])
        }
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
        geo.setIndex(idx)
        clipToRing(geo, pts, heightAt, lift)
        geo.computeVertexNormals()
        const mesh = new THREE.Mesh(geo, mat)
        mesh.receiveShadow = true
        mesh.userData.kind = 'ground'
        group.add(mesh)
        const ep = []
        for (let i = 0; i < pts.length; i++) {
            const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length]
            const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 2))
            for (let s = 0; s < n; s++) {
                const p = [ax + (bx - ax) * s / n, az + (bz - az) * s / n], q = [ax + (bx - ax) * (s + 1) / n, az + (bz - az) * (s + 1) / n]
                const yp = heightAt(p[0], p[1]) + lift, yq = heightAt(q[0], q[1]) + lift
                ep.push(p[0], yp, p[1], q[0], yq, q[1], q[0], yq - 0.45, q[1], p[0], yp, p[1], q[0], yq - 0.45, q[1], p[0], yp - 0.45, p[1])
            }
        }
        const eg = new THREE.BufferGeometry()
        eg.setAttribute('position', new THREE.Float32BufferAttribute(ep, 3))
        eg.computeVertexNormals()
        const edge = new THREE.Mesh(eg, edgeMat)
        edge.material.side = THREE.DoubleSide
        edge.receiveShadow = true
        edge.userData.kind = 'ground'
        group.add(edge)
    }
    const heightIn = (x, z) => {
        for (const r of rings) if (pointInRing(x, z, r)) return heightAt(x, z) + lift
        return null
    }
    return { group, heightIn, rings }
}

function clipToRing(geo, ring, heightAt, lift) {
    const pos = geo.attributes.position
    const flat = ring.flat()
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i)
        if (pointInRing(x, z, ring)) continue
        let best = null, bd = Infinity
        for (let k = 0; k < ring.length; k++) {
            const [ax, az] = ring[k], [bx, bz] = ring[(k + 1) % ring.length]
            const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2))
            const px = ax + dx * t, pz = az + dz * t, d = Math.hypot(px - x, pz - z)
            if (d < bd) { bd = d; best = [px, pz] }
        }
        if (best && bd < 2.2) pos.setXYZ(i, best[0], heightAt(best[0], best[1]) + lift, best[1])
    }
}
