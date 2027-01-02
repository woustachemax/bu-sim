import { record } from './record.mjs'
const deg = (r) => +(r * 180 / Math.PI).toFixed(1)
const trace = async (page, ms) => page.evaluate((ms) => new Promise(res => {
    const P = window.__debug.world.player, t0 = performance.now(), out = []
    const f = () => { out.push([(performance.now() - t0) / 1000, P.yaw]); performance.now() - t0 < ms ? requestAnimationFrame(f) : res(out) }
    requestAnimationFrame(f)
}), ms)
const summarize = (name, tr, y0) => {
    const ys = tr.map(([, y]) => deg(y - y0))
    const pick = [0, 1, 2, 3, 4, 5, 6, 8].map(s => { const r = tr.find(([t]) => t >= s); return r ? `${s}s:${deg(r[1] - y0)}` : '' }).filter(Boolean)
    const rates = tr.slice(1).map(([t, y], i) => Math.abs(y - tr[i][1]) / Math.max(0.004, t - tr[i][0]))
    console.log(name, pick.join(' '), 'maxRate', deg(Math.max(...rates)) + 'deg/s', 'final', ys.at(-1))
}
const r = await record('shots/review/s2_follow_camera', 'http://localhost:5199/?cam=-14,0,36&look=-14,0,0&mode=walk&noui&hour=16.5', async (page) => {
    const y0 = await page.evaluate(() => window.__debug.world.player.yaw)
    await page.keyboard.down('KeyW'); await page.waitForTimeout(1200)
    await page.keyboard.down('KeyA')
    const t1 = await trace(page, 7000)
    await page.keyboard.up('KeyA'); await page.keyboard.up('KeyW')
    summarize('W+A', t1, y0)
    await page.waitForTimeout(800)
    let ya = await page.evaluate(() => window.__debug.world.player.yaw)
    await page.keyboard.down('KeyD'); const t2 = await trace(page, 3000); await page.keyboard.up('KeyD')
    summarize('D only', t2, ya)
    ya = await page.evaluate(() => window.__debug.world.player.yaw)
    await page.keyboard.down('KeyS'); await page.keyboard.down('KeyA'); const t3 = await trace(page, 3000); await page.keyboard.up('KeyA'); await page.keyboard.up('KeyS')
    summarize('S+A', t3, ya)
    ya = await page.evaluate(() => window.__debug.world.player.yaw)
    await page.keyboard.down('KeyW'); await page.keyboard.down('KeyD')
    await page.evaluate(() => { const P = window.__debug.world.player; P.lastMouse = performance.now(); P.mouseMoved = true })
    const t4 = await trace(page, 4500); await page.keyboard.up('KeyD'); await page.keyboard.up('KeyW')
    summarize('W+D after mouse', t4, ya)
    return true
}, { secs: 20 })
