import { chromium } from 'playwright'
const out = process.argv[2] || 'shots/review/leaf'
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => console.log('pageerror', e.message))
await page.goto('http://localhost:5199/?cam=-30,0,46&look=-30,0,0&mode=walk&noui&hour=13')
await page.waitForFunction(() => window.__ready === true && window.__debug?.world?.player?.ready, null, { timeout: 120000 })
await page.waitForTimeout(1500)
const info = await page.evaluate(() => {
    const { world } = window.__debug, P = world.player
    const m = new (P.pos.constructor)(), pts = []
    for (const t of world.streamer.tiles) if (t.root) t.root.traverse(o => {
        if (!o.isInstancedMesh || !/leaf/.test(o.material.name)) return
        const M = new o.matrixWorld.constructor()
        for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, M); M.premultiply(o.matrixWorld); m.setFromMatrixPosition(M); pts.push([m.x, m.z, o.name]) }
    })
    pts.sort((a, b) => Math.hypot(a[0] + 30, a[1] - 46) - Math.hypot(b[0] + 30, b[1] - 46))
    const [tx, tz] = pts[0]
    const px = tx + 1.2, pz = tz + 1.6
    const fx = px - tx, fz = pz - tz
    P.spawn(px, pz, null, Math.atan2(-fx, -fz))
    P.pitchT = P.pitch = -0.55
    return { tree: [tx, tz], player: [px, pz] }
})
console.log(JSON.stringify(info))
await page.waitForFunction(() => window.__debug.world.player.ready, null, { timeout: 60000 })
await page.waitForTimeout(2500)
await page.screenshot({ path: out + '_after.png' })
await page.evaluate(() => Object.defineProperty(window.__debug.world.streamer.fade.uFadeOn, 'value', { get: () => 0, set() {} }))
await page.waitForTimeout(500)
await page.screenshot({ path: out + '_before.png' })
await browser.close()
