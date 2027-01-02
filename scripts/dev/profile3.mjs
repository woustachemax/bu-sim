import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--ignore-gpu-blocklist', '--window-size=1600,960'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
await page.goto('http://localhost:5199/?cam=-12,0,32&look=-12,0,0&mode=walk&hour=16.5')
await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 })
await page.waitForTimeout(6000)
console.log(await page.evaluate(async () => {
    const { world, renderer } = window.__debug
    const m = async () => { const t = []; let l = performance.now(); const t0 = l; await new Promise(r => { const f = () => { const n = performance.now(); t.push(n - l); l = n; n - t0 < 3000 ? requestAnimationFrame(f) : r() }; requestAnimationFrame(f) }); t.sort((a, b) => a - b); return `${(t.length / 3).toFixed(1)}fps p95 ${t[Math.floor(t.length * 0.95)].toFixed(1)}` }
    const out = { base: await m() }
    const trees = []; world.streamer.group.traverse(o => { if (o.isInstancedMesh) trees.push(o) })
    let inst = 0; for (const t of trees) if (t.castShadow) inst += t.count
    out.shadowTreeInstances = inst
    const S = world.streamer; const upd = S.update.bind(S); S.update = (...a) => { upd(...a); for (const t of trees) t.castShadow = false }
    await m(); out.noTreeShadow = await m(); S.update = upd
    await m()
    out.shadowStatic = (() => { let n = 0; window.__debug.scene.traverse(o => { if (o.isMesh && o.castShadow && o.visible) n++ }); return n })()
    return JSON.stringify(out)
}))
await browser.close()
