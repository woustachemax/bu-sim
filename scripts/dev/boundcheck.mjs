import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.on('pageerror', (e) => console.log('pageerror', e.message))
await page.goto('http://localhost:5199/?cam=0,0,120&look=0,0,300&mode=walk&hour=18.75&freeze')
await page.waitForFunction(() => window.__ready === true && window.__debug.world.player.ready, null, { timeout: 120000 })
const track = await page.evaluate(async () => {
    const P = window.__debug.world.player
    P.yawT = Math.PI; P.keys.KeyW = true; P.keys.ShiftLeft = true
    const out = []
    for (let i = 0; i < 10; i++) { await new Promise(r => setTimeout(r, 1000)); out.push(+P.pos.z.toFixed(1)) }
    P.keys = {}
    return out
})
console.log('walk south z over 10 s', track.join(' '))
await page.screenshot({ path: 'shots/s4_boundary.png' })
const aerial = await page.evaluate(async () => {
    document.querySelector('#modeSeg button[data-mode="orbit"]').click()
    await new Promise(r => setTimeout(r, 300))
    const d = window.__debug
    const target = d.world.player.pos.clone()
    return 'ok'
})
await browser.close()
