import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--ignore-gpu-blocklist', '--window-size=1600,960', '--disable-gpu-vsync', '--disable-frame-rate-limit'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
await page.goto('http://localhost:5199/?cam=-12,0,32&look=-12,0,0&mode=walk&hour=16.5')
await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 })
await page.waitForTimeout(6000)
console.log(await page.evaluate(async () => {
    const { ao } = window.__debug
    const m = async () => { const t = []; let l = performance.now(); const t0 = l; await new Promise(r => { const f = () => { const n = performance.now(); t.push(n - l); l = n; n - t0 < 3000 ? requestAnimationFrame(f) : r() }; requestAnimationFrame(f) }); t.sort((a, b) => a - b); return `${(t.length / 3).toFixed(1)}fps p95 ${t[Math.floor(t.length * 0.95)].toFixed(1)}` }
    const out = { uncapped_base: await m() }
    ao.setQualityMode('Performance'); await m(); out.aoPerformance = await m()
    ao.setQualityMode('Neural-Performance'); await m(); out.aoNeural = await m()
    return JSON.stringify(out)
}))
await browser.close()
