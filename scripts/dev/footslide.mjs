import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 900, height: 700 } })
await page.goto('http://localhost:5199/?cam=1.5,0,40&look=1.5,0,0&mode=walk&noui&hour=13')
await page.waitForFunction(() => window.__ready === true && window.__debug?.world?.player?.ready, null, { timeout: 120000 })
await page.waitForTimeout(1000)
const sweep = process.argv[2] === 'sweep'
const base = await page.evaluate(() => ({ ...window.__debug.world.player.stride }))
const runs = sweep ? [0.85, 1, 1.15].flatMap(k => [['walk x' + k, false, k], ['run x' + k, true, k]]) : [['walk', false, 1], ['run', true, 1]]
for (const [label, shift, k] of runs) {
    await page.evaluate(({ base, k }) => { const P = window.__debug.world.player; P.stride = { Walk: base.Walk * k, Run: base.Run * k }; P.spawn(1.5, 40, null, 0) }, { base, k })
    await page.waitForTimeout(800)
    if (shift) await page.keyboard.down('ShiftLeft')
    await page.keyboard.down('KeyW')
    await page.waitForTimeout(1500)
    const r = await page.evaluate(() => new Promise(res => {
        const P = window.__debug.world.player, V = P.pos.constructor, out = []
        let last = null, t0 = performance.now()
        const tick = () => {
            const feet = ['LeftToeBase', 'RightToeBase'].map(n => P.bones[n].getWorldPosition(new V()))
            const f = feet[0].y < feet[1].y ? 0 : 1
            const now = performance.now()
            if (last && last.f === f) {
                const dt = (now - last.t) / 1000
                out.push({ slide: Math.hypot(feet[f].x - last.p.x, feet[f].z - last.p.z) / dt, h: feet[f].y - P.group.position.y })
            }
            last = { f, p: feet[f].clone(), t: now }
            if (now - t0 < 3000) requestAnimationFrame(tick); else res({ out, sp: Math.hypot(P.vel.x, P.vel.z), ts: P.actions.Walk.timeScale, tr: P.actions.Run.timeScale, w: P.weights })
        }
        requestAnimationFrame(tick)
    }))
    await page.keyboard.up('KeyW')
    if (shift) await page.keyboard.up('ShiftLeft')
    const planted = r.out.filter(o => o.h < 0.08).map(o => o.slide).sort((a, b) => a - b)
    const med = planted[Math.floor(planted.length / 2)]
    console.log(label, 'speed', r.sp.toFixed(2), 'walkTS', r.ts.toFixed(2), 'runTS', r.tr.toFixed(2), 'weights', JSON.stringify(Object.fromEntries(Object.entries(r.w).map(([k, v]) => [k, +v.toFixed(2)]))), 'planted-foot speed median', med?.toFixed(2), 'p90', planted[Math.floor(planted.length * 0.9)]?.toFixed(2), 'n', planted.length)
}
await browser.close()
