import { chromium } from 'playwright'
const SHOTS = [
    ['seal', [4.7, 10.5], [4.7, 0], 18.75, ''],
    ['rhett_bench', [174.5, -54.2], [175.6, -56.4], 18.75, 'sit'],
    ['burock', [-40, -76], [-46, -82], 18.75, ''],
    ['pavement', [-53, 71], [-54, 76], 18.75, ''],
    ['dugout', [47, 94.5], [49, 99], 18.75, ''],
    ['tanthonys', [-1238, -95], [-1240, -101], 21.0, ''],
    ['beach', [-14, -70], [-22, -78], 18.75, ''],
    ['citgo_night', [880, 196], [921, 150], 21.5, 'look_up'],
    ['agganis', [-906, -110], [-913.5, -117.5], 18.75, ''],
    ['marathon', [760, 212], [700, 225], 11.0, 'marathon'],
]
const only = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] })
for (const [name, at, look, hour, action] of SHOTS) {
    if (only.length && !only.includes(name)) continue
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
    const errs = []
    page.on('pageerror', (e) => errs.push(e.message))
    await page.goto(`http://localhost:5199/?cam=${at[0]},0,${at[1]}&look=${look[0]},0,${look[1]}&mode=walk&hour=${hour}&ui&freeze`)
    await page.waitForFunction(() => window.__ready === true && window.__debug.world.player.ready, null, { timeout: 120000 })
    await page.waitForFunction(() => { const c = window.__debug.world.collision; return !c.queue.length && !c.busy }, null, { timeout: 60000 })
    if (action === 'sit') await page.evaluate(() => window.__debug.world.eggs.interact())
    if (action === 'look_up') await page.evaluate(() => { window.__debug.world.player.pitchT = 0.35 })
    if (action === 'marathon') await page.keyboard.press('KeyM')
    await page.waitForTimeout(2500)
    const info = await page.evaluate(() => ({ cap: document.querySelector('#placeCaption').textContent, found: window.__debug.world.eggs.count }))
    await page.screenshot({ path: `shots/egg_${name}.png` })
    console.log(name, JSON.stringify(info), errs.slice(0, 2).join(' | '))
    await page.close()
}
await browser.close()
