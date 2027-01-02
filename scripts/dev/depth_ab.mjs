import { chromium } from 'playwright'
const spots = { marsh: 'cam=-12,0,32&look=-12,0,0&mode=walk&hour=16.5', aerial: 'cam=40,70,110&look=0,5,0&hour=16.5', far: 'cam=-300,700,900&look=0,0,0&hour=13' }
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--ignore-gpu-blocklist', '--window-size=1600,960'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.on('pageerror', (e) => console.log('pageerror', e.message))
page.on('console', (m) => /error/i.test(m.type()) && console.log('console', m.text().slice(0, 200)))
for (const depth of process.argv.slice(2)) for (const [name, q] of Object.entries(spots)) {
    await page.goto(`http://localhost:5199/?${q}&noui&depth=${depth}`)
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 })
    await page.waitForTimeout(5000)
    const r = await page.evaluate(async () => { let n = 0; const t0 = performance.now(); await new Promise(r => { const f = () => { n++; performance.now() - t0 < 3000 ? requestAnimationFrame(f) : r() }; requestAnimationFrame(f) }); const c = window.__debug.renderer.capabilities; return { fps: +(n / 3).toFixed(1), rev: c.reversedDepthBuffer, log: c.logarithmicDepthBuffer } })
    await page.screenshot({ path: `shots/review/depth_${depth}_${name}.png` })
    console.log(depth, name, JSON.stringify(r))
}
await browser.close()
