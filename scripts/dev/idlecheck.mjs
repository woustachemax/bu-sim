import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 900, height: 900 } })
await page.goto('http://localhost:5199/?cam=1.5,0,34&look=1.5,0,0&mode=walk&hour=13&freeze&noui&idleframe=20')
await page.waitForFunction(() => window.__ready === true && window.__debug.world.player.ready, null, { timeout: 120000 })
await page.evaluate(() => { const P = window.__debug.world.player; P.yawT = P.yaw = Math.PI; P.facing = 0 })
await page.waitForTimeout(1500)
await page.screenshot({ path: 'shots/idle_front.png' })
await browser.close()
