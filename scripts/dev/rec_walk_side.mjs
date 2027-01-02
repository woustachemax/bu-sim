import { record } from './record.mjs'
const r = await record('shots/review/s1_brisk_walk', 'http://localhost:5199/?cam=-30,0,40&look=40,0,52&mode=walk&noui&hour=16.5', async (page) => {
    await page.evaluate(() => {
        const P = window.__debug.world.player, cam = window.__debug.camera, orig = P._camera.bind(P)
        P._camera = (dt) => { orig(dt); cam.position.set(P.pos.x - Math.cos(P.yaw) * 0 + 0.5, P.visualY + 1.2, P.pos.z + 4.2); cam.lookAt(P.pos.x + 0.5, P.visualY + 0.9, P.pos.z) }
    })
    await page.keyboard.down('KeyW'); await page.waitForTimeout(8500); await page.keyboard.up('KeyW'); await page.waitForTimeout(1500)
    return page.evaluate(() => { const P = window.__debug.world.player; return { ts: P.actions.Walk.timeScale.toFixed(2), stride: P.stride.Walk.toFixed(2) } })
}, { secs: 10 })
console.log(JSON.stringify(r))
