// Small geometry helpers shared by the world builders.
// Data arrives as flat [x0, z0, x1, z1, ...] arrays in meters.

export const LAT0 = 42.35055
export const LON0 = -71.10655
const M_LAT = 111132.92 - 559.82 * Math.cos(2 * LAT0 * Math.PI / 180)
const M_LON = 111412.84 * Math.cos(LAT0 * Math.PI / 180)

export function project(lat, lon) {
    return [(lon - LON0) * M_LON, -(lat - LAT0) * M_LAT]
}

export function pairs(flat) {
    const out = []
    for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]])
    return out
}

export function pointInRing(x, z, ring) {
    let inside = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, zi] = ring[i]
        const [xj, zj] = ring[j]
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) inside = !inside
    }
    return inside
}

export function ringArea(ring) {
    let a = 0
    for (let i = 0, n = ring.length; i < n; i++) {
        const [x1, z1] = ring[i]
        const [x2, z2] = ring[(i + 1) % n]
        a += x1 * z2 - x2 * z1
    }
    return a / 2
}

export function centroid(ring) {
    let x = 0, z = 0
    const n = ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.length - 1 : ring.length
    for (let i = 0; i < n; i++) { x += ring[i][0]; z += ring[i][1] }
    return [x / n, z / n]
}

export function bbox(ring) {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
    for (const [x, z] of ring) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (z < minZ) minZ = z
        if (z > maxZ) maxZ = z
    }
    return { minX, minZ, maxX, maxZ }
}

export function polylineLength(pts) {
    let L = 0
    for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    return L
}

/** Cumulative distances along a polyline. */
export function cumulative(pts) {
    const d = [0]
    for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    return d
}

/** Sample a polyline at distance s; returns [x, z, dirX, dirZ]. */
export function sampleAt(pts, cum, s) {
    const L = cum.at(-1)
    s = Math.max(0, Math.min(L, s))
    let lo = 0, hi = cum.length - 1
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (cum[mid] <= s) lo = mid
        else hi = mid
    }
    const seg = cum[hi] - cum[lo] || 1
    const t = (s - cum[lo]) / seg
    const [x0, z0] = pts[lo]
    const [x1, z1] = pts[hi]
    const dx = x1 - x0, dz = z1 - z0
    const l = Math.hypot(dx, dz) || 1
    return [x0 + dx * t, z0 + dz * t, dx / l, dz / l, lo, t]
}

/** Offset a polyline sideways by `off` meters (positive = right of travel direction, with z pointing south). */
export function offsetPolyline(pts, off) {
    const out = []
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i]
        const a = pts[Math.max(0, i - 1)]
        const b = pts[Math.min(pts.length - 1, i + 1)]
        let dx = b[0] - a[0], dz = b[1] - a[1]
        const l = Math.hypot(dx, dz) || 1
        dx /= l; dz /= l
        out.push([p[0] - dz * off, p[1] + dx * off])
    }
    return out
}

/**
 * Append a flat ribbon (triangle list, facing +y) along a polyline.
 * yFn(i) gives the height of vertex i. Returns number of vertices added.
 */
export function pushRibbon(pos, uv, pts, width, yFn, color = null, colors = null) {
    const n = pts.length
    if (n < 2) return 0
    const hw = width / 2
    const left = [], right = []
    let u = 0
    const us = [0]
    for (let i = 0; i < n; i++) {
        const p = pts[i]
        let nx, nz
        if (i === 0 || i === n - 1) {
            const a = pts[i === 0 ? 0 : n - 2]
            const b = pts[i === 0 ? 1 : n - 1]
            const dx = b[0] - a[0], dz = b[1] - a[1]
            const l = Math.hypot(dx, dz) || 1
            nx = -dz / l; nz = dx / l
        } else {
            const a = pts[i - 1], b = pts[i + 1]
            let d1x = p[0] - a[0], d1z = p[1] - a[1]
            let d2x = b[0] - p[0], d2z = b[1] - p[1]
            const l1 = Math.hypot(d1x, d1z) || 1, l2 = Math.hypot(d2x, d2z) || 1
            d1x /= l1; d1z /= l1; d2x /= l2; d2z /= l2
            const n1x = -d1z, n1z = d1x, n2x = -d2z, n2z = d2x
            let mx = n1x + n2x, mz = n1z + n2z
            const ml = Math.hypot(mx, mz)
            if (ml < 1e-3) { mx = n1x; mz = n1z } else { mx /= ml; mz /= ml }
            const dot = mx * n1x + mz * n1z
            const scale = 1 / Math.max(dot, 0.5) // miter limit
            nx = mx * scale; nz = mz * scale
        }
        left.push([p[0] + nx * hw, p[1] + nz * hw])
        right.push([p[0] - nx * hw, p[1] - nz * hw])
        if (i > 0) { u += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]); us.push(u) }
    }
    let count = 0
    for (let i = 0; i < n - 1; i++) {
        const y0 = yFn(i), y1 = yFn(i + 1)
        const L0 = left[i], R0 = right[i], L1 = left[i + 1], R1 = right[i + 1]
        // two triangles, counter-clockwise when seen from above (+y)
        const tri = [
            [R0, y0, us[i], 0], [L0, y0, us[i], 1], [L1, y1, us[i + 1], 1],
            [R0, y0, us[i], 0], [L1, y1, us[i + 1], 1], [R1, y1, us[i + 1], 0],
        ]
        for (const [p, y, uu, vv] of tri) {
            pos.push(p[0], y, p[1])
            if (uv) uv.push(uu, vv)
            if (colors && color) colors.push(color.r, color.g, color.b)
            count++
        }
    }
    return count
}

/** Deterministic pseudo-random in [0,1) from a number. */
export function rand(seed) {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
    return x - Math.floor(x)
}
