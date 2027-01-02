import { record } from './record.mjs'
const r = await record('shots/review/s3_trees_walk', 'http://localhost:5199/?cam=-62,0,36.4&look=40,0,53.2&mode=walk&noui&hour=15.5', async (page) => {
    await page.evaluate(() => {
        const S = window.__debug.world.streamer
        window.__tog = { shadow: 0, vis: 0, frames: 0 }
        const seen = new Map()
        const f = () => {
            window.__tog.frames++
            S.group.traverse(o => {
                if (!o.isInstancedMesh) return
                const prev = seen.get(o)
                if (prev) { if (prev[0] !== o.castShadow) window.__tog.shadow++; if (prev[1] !== o.visible) window.__tog.vis++ }
                seen.set(o, [o.castShadow, o.visible])
            })
            requestAnimationFrame(f)
        }
        requestAnimationFrame(f)
    })
    await page.keyboard.down('KeyW'); await page.waitForTimeout(14000); await page.keyboard.up('KeyW')
    return page.evaluate(() => ({ ...window.__tog, pos: window.__debug.world.player.pos.toArray().map(v => +v.toFixed(1)) }))
}, { secs: 14 })
console.log(JSON.stringify(r))
