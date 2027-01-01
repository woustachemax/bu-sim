// Usage: node scripts/shot.mjs <name> "<cam x,y,z>" "<look x,y,z>" [hour] [extra query]
// Saves shots/<name>.png and prints fps / draw calls / GPU string.
import { chromium } from 'playwright'

const [name = 'shot', cam = '-6,1.7,76', look = '6,12,2', hour = '18.75', extra = ''] = process.argv.slice(2)
const ui = /(^|&)ui(&|$)/.test(extra)
const url = `http://localhost:5199/?cam=${cam}&look=${look}&hour=${hour}${ui ? '' : '&noui'}${extra ? '&' + extra : ''}`
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
const logs = []
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`))
page.on('response', (r) => r.status() >= 400 && logs.push(`[http ${r.status()}] ${r.url()}`))
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`))
await page.goto(url)
await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 })
await page.waitForFunction(() => { const c = window.__debug?.world?.collision; return !c || (!c.queue.length && !c.busy) }, null, { timeout: 90000 })
await page.waitForTimeout(4000)
const stats = await page.evaluate(async () => {
    const gl = window.__debug.renderer.getContext()
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown'
    let frames = 0
    const t0 = performance.now()
    await new Promise((res) => { const f = () => { frames++; performance.now() - t0 < 3000 ? requestAnimationFrame(f) : res() }; requestAnimationFrame(f) })
    const { renderer, scene, camera } = window.__debug
    renderer.info.autoReset = false; renderer.info.reset()
    renderer.render(scene, camera)
    const info = renderer.info
    renderer.info.autoReset = true
    return { gpu, fps: +(frames / ((performance.now() - t0) / 1000)).toFixed(1), calls: info.render.calls, triangles: info.render.triangles }
})
await page.screenshot({ path: `shots/${name}.png` })
console.log(JSON.stringify(stats))
console.log(logs.filter(l => /hero|error|warn/i.test(l)).join('\n'))
await browser.close()
