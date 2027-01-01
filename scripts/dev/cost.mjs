import { chromium } from 'playwright'
const q = process.argv[2]
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.on('pageerror', (e) => console.log('pageerror', e.message))
await page.goto('http://localhost:5199/?' + q)
await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 })
await page.waitForFunction(() => { const c = window.__debug?.world?.collision; return !c || (!c.queue.length && !c.busy) }, null, { timeout: 90000 })
const fps = () => page.evaluate(async () => { let f = 0; const t0 = performance.now(); await new Promise(r => { const k = () => { f++; performance.now() - t0 < 2500 ? requestAnimationFrame(k) : r() }; requestAnimationFrame(k) }); return +(f / 2.5).toFixed(1) })
const toggle = (expr) => page.evaluate(expr)
console.log('base', await fps())
for (const [name, expr] of [
  ['no trees', `window.__debug.scene.traverse(o => { if (o.isInstancedMesh && /leaf/.test(o.material.name)) o.visible = false })`],
  ['no tree shadows', `window.__debug.scene.traverse(o => { if (o.isInstancedMesh) { o.visible = true; o.castShadow = false } })`],
  ['no ao', `window.__debug.ao && (window.__debug.ao.enabled = false)`],
  ['no shadows', `window.__debug.renderer.shadowMap.enabled = false`],
]) { await toggle(expr); console.log(name, await fps()) }
await browser.close()
