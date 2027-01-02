import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--ignore-gpu-blocklist', '--window-size=1600,960'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
await page.goto('http://localhost:5199/?cam=-12,0,32&look=-12,0,0&mode=walk&hour=16.5')
await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 })
await page.waitForTimeout(5000)
console.log(await page.evaluate(async () => {
    const { ao } = window.__debug
    const measure = async () => { let n = 0; const t0 = performance.now(); await new Promise(r => { const f = () => { n++; performance.now() - t0 < 2500 ? requestAnimationFrame(f) : r() }; requestAnimationFrame(f) }); return +(n / 2.5).toFixed(1) }
    const out = { eff: JSON.stringify(ao.effectiveConfiguration) }
    for (const m of ['Neural-Performance', 'Performance', 'Low', 'Medium']) { ao.setQualityMode(m); await measure(); out[m] = await measure() }
    ao.setQualityMode('Performance'); ao.configuration.denoiseIterations = 1; await measure(); out.perf1iter = await measure()
    ao.enabled = false; out.off = await measure()
    return JSON.stringify(out)
}))
await browser.close()
