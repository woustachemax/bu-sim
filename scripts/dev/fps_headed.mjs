import { chromium } from 'playwright'
const label = process.argv[2] || 'fps'
const spots = [
    ['marsh_walk', 'cam=-12,0,32&look=-12,0,0&mode=walk&hour=16.5'],
    ['marsh_walk_moving', 'cam=-12,0,32&look=-12,0,0&mode=walk&hour=16.5', true],
    ['marsh_aerial', 'cam=40,70,110&look=0,5,0&hour=16.5'],
]
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--ignore-gpu-blocklist', '--window-size=1600,960'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.on('pageerror', (e) => console.log('pageerror', e.message))
const out = {}
for (const [name, q, move] of spots) {
    await page.goto('http://localhost:5199/?' + q)
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 })
    await page.waitForFunction(() => { const c = window.__debug?.world?.collision; return !c || (!c.queue.length && !c.busy) }, null, { timeout: 90000 })
    await page.waitForTimeout(9000)
    if (move) await page.keyboard.down('KeyW')
    const r = await page.evaluate(async () => {
        const times = []; let last = performance.now(); const t0 = last
        await new Promise((res) => { const f = () => { const n = performance.now(); times.push(n - last); last = n; n - t0 < 5000 ? requestAnimationFrame(f) : res() }; requestAnimationFrame(f) })
        times.sort((a, b) => a - b)
        return { fps: +(times.length / 5).toFixed(1), p95ms: +times[Math.floor(times.length * 0.95)].toFixed(1), worstMs: +times.at(-1).toFixed(1) }
    })
    if (move) await page.keyboard.up('KeyW')
    out[name] = r
}
console.log(label, JSON.stringify(out))
await browser.close()
