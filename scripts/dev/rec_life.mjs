import { record } from './record.mjs'
const r = await record('shots/review/s6_life_walk', 'http://localhost:5199/?cam=-50,0,38.5&look=60,0,57&mode=walk&hour=16.5', async (page) => {
    await page.keyboard.down('KeyW'); await page.waitForTimeout(12000)
    await page.evaluate(() => { const P = window.__debug.world.player; P.yawT += 0.9 })
    await page.waitForTimeout(8500); await page.keyboard.up('KeyW')
    return page.evaluate(() => {
        const w = window.__debug.world, P = w.player
        const peds = w.pedestrians.group.children.filter(c => c.visible && c.position.distanceTo(P.pos) < 60).length
        return { pedsWithin60m: peds, trains: w.trains.count, pos: P.pos.toArray().map(v => +v.toFixed(1)) }
    })
}, { secs: 21 })
console.log(JSON.stringify(r))
