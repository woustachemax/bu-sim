import { chromium } from 'playwright'
const q = process.argv[2]
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.on('pageerror', (e) => console.log('pageerror', e.message))
await page.goto('http://localhost:5199/?' + q)
await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 })
for (let k = 0; k < 4; k++) {
  const r = await page.evaluate(async () => {
    let frames = 0, worst = 0, last = performance.now(); const t0 = last
    await new Promise((res) => { const f = () => { const n = performance.now(); worst = Math.max(worst, n - last); last = n; frames++; n - t0 < 3000 ? requestAnimationFrame(f) : res() }; requestAnimationFrame(f) })
    const c = window.__debug.world?.collision
    return { fps: +(frames / 3).toFixed(1), worstMs: +worst.toFixed(1), bvh: c ? c.list.length : -1, queue: c ? c.queue.length : -1 }
  })
  console.log(JSON.stringify(r))
}
await browser.close()
