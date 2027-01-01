// Runtime copy of scripts/lib/terrain.mjs sample(): same 4 m grid and triangulation as the built tiles,
// so trains, cars, lamps and the walking camera sit exactly on the rendered ground.
export async function loadTerrain(prefix = '/data/terrain4') {
    const meta = await (await fetch(prefix + '.json')).json()
    const data = new Float32Array(await (await fetch(prefix + '.bin')).arrayBuffer())
    const { x0, z0, res, nx, nz } = meta
    const at = (i, k) => data[Math.max(0, Math.min(nz - 1, k)) * nx + Math.max(0, Math.min(nx - 1, i))]
    const sample = (x, z) => {
        const fx0 = (x - x0) / res, fz0 = (z - z0) / res
        const i = Math.max(0, Math.min(nx - 2, Math.floor(fx0))), k = Math.max(0, Math.min(nz - 2, Math.floor(fz0)))
        const fx = Math.max(0, Math.min(1, fx0 - i)), fz = Math.max(0, Math.min(1, fz0 - k))
        const v00 = at(i, k), v10 = at(i + 1, k), v01 = at(i, k + 1), v11 = at(i + 1, k + 1)
        return fx >= fz ? v00 + fx * (v10 - v00) + fz * (v11 - v10) : v00 + fz * (v01 - v00) + fx * (v11 - v01)
    }
    return { ...meta, sample }
}
