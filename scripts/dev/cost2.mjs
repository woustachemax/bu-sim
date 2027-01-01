import { chromium } from 'playwright'
const q = process.argv[2]
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.on('pageerror', (e) => console.log('pageerror', e.message))
await page.goto('http://localhost:5199/?' + q)
await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 })
await page.waitForFunction(() => { const c = window.__debug?.world?.collision; return !c || (!c.queue.length && !c.busy) }, null, { timeout: 90000 })
await page.waitForTimeout(2000)
const fps = () => page.evaluate(async () => { let f = 0; const t0 = performance.now(); await new Promise(r => { const k = () => { f++; performance.now() - t0 < 2500 ? requestAnimationFrame(k) : r() }; requestAnimationFrame(k) }); return +(f / 2.5).toFixed(1) })
const cpu = () => page.evaluate(() => { const w = window.__debug.world; const t0 = performance.now(); for (let i = 0; i < 20; i++) w.player.update(1 / 60); return +((performance.now() - t0) / 20).toFixed(2) })
console.log('base', await fps(), 'player ms', await cpu())
for (const [name, expr] of (process.argv[3] ? JSON.parse(process.argv[3]) : [
  ['no props', `window.__props.group.visible = false`],
  ['no cars', `window.__debug.world.cars.mesh.visible = false`],
  ['no player', `window.__debug.world.player.group.visible = false`],
  ['no eggs', `window.__debug.world.eggs.group.visible = false`],
  ['no shadows', `window.__debug.renderer.shadowMap.enabled = false`],
])) { await page.evaluate(expr); console.log(name, await fps()) }
await browser.close()
