import { chromium } from 'playwright'
const q = process.argv[2] || 'cam=-12,0,32&look=-12,0,0&mode=walk&hour=16.5'
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--ignore-gpu-blocklist', '--window-size=1600,960'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.on('pageerror', (e) => console.log('pageerror', e.message))
await page.goto('http://localhost:5199/?' + q)
await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 })
await page.waitForTimeout(5000)
const res = await page.evaluate(async () => {
    const { renderer, scene, composer, world, ao } = window.__debug
    const measure = async () => { let n = 0; const t0 = performance.now(); await new Promise(r => { const f = () => { n++; performance.now() - t0 < 2500 ? requestAnimationFrame(f) : r() }; requestAnimationFrame(f) }); return +(n / 2.5).toFixed(1) }
    const out = { dpr: renderer.getPixelRatio(), log: renderer.capabilities.logarithmicDepthBuffer, info: null }
    out.base = await measure()
    renderer.info.autoReset = false; renderer.info.reset(); composer.render(); out.info = { calls: renderer.info.render.calls, tris: renderer.info.render.triangles }; renderer.info.autoReset = true
    ao.enabled = false; out.noAO = await measure(); ao.enabled = true
    renderer.shadowMap.enabled = false; scene.traverse(o => { if (o.material) o.material.needsUpdate = true }); out.noShadow = await measure(); renderer.shadowMap.enabled = true; scene.traverse(o => { if (o.material) o.material.needsUpdate = true }); await measure()
    const trees = []; world.streamer.group.traverse(o => { if (o.isInstancedMesh) trees.push(o) }); trees.forEach(t => t.visible = false); out.noTrees = await measure(); trees.forEach(t => t.visible = true)
    const sky = scene.getObjectByName('skyline'); if (sky) { sky.visible = false; out.noSkyline = await measure(); sky.visible = true }
    renderer.setPixelRatio(0.5); composer.setPixelRatio?.(0.5); out.halfRes = await measure(); renderer.setPixelRatio(out.dpr); composer.setPixelRatio?.(out.dpr)
    const osmb = []; world.streamer.group.traverse(o => { if (o.isMesh && (o.userData.kind || o.parent?.userData?.kind) === 'osmb') osmb.push(o) }); osmb.forEach(o => o.visible = false); out.noOsmb = await measure(); osmb.forEach(o => o.visible = true)
    return out
})
console.log(JSON.stringify(res))
await browser.close()
