import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--ignore-gpu-blocklist', '--window-size=1600,960'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
await page.goto('http://localhost:5199/?cam=-12,0,32&look=-12,0,0&mode=walk&hour=16.5')
await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 })
await page.waitForTimeout(6000)
console.log(await page.evaluate(async () => {
    const { world, renderer, scene } = window.__debug
    const m = async () => { const t = []; let l = performance.now(); const t0 = l; await new Promise(r => { const f = () => { const n = performance.now(); t.push(n - l); l = n; n - t0 < 3000 ? requestAnimationFrame(f) : r() }; requestAnimationFrame(f) }); t.sort((a, b) => a - b); return `${(t.length / 3).toFixed(1)}fps p95 ${t[Math.floor(t.length * 0.95)].toFixed(1)}` }
    const out = { base: await m() }
    world.pedestrians.group.visible = false; const pu = world.pedestrians.update; world.pedestrians.update = () => {}; out.noPeds = await m(); world.pedestrians.update = pu
    world.cars.mesh.visible = false; out.noCars = await m(); world.cars.mesh.visible = true
    world.surfaces.group.visible = false; out.noSurfaces = await m(); world.surfaces.group.visible = true
    document.querySelector('#labels').style.display = 'none'; out.noLabels = await m(); document.querySelector('#labels').style.display = ''
    const sm = renderer.shadowMap; const orig = Object.getOwnPropertyDescriptor(sm, 'needsUpdate'); let frames = 0
    out.info = (() => { renderer.info.autoReset = false; renderer.info.reset(); window.__debug.composer.render(); const r = { calls: renderer.info.render.calls, tris: renderer.info.render.triangles }; renderer.info.autoReset = true; return r })()
    return JSON.stringify(out)
}))
await browser.close()
