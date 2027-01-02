import { chromium } from 'playwright'
const [start = '-10,0,40', look = '6,0,-20', secs = '8'] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => console.log('pageerror', e.message))
await page.goto(`http://localhost:5199/?cam=${start}&look=${look}&mode=walk&noui&hour=13`)
await page.waitForFunction(() => window.__ready === true && window.__debug?.world?.player?.ready, null, { timeout: 120000 })
await page.waitForTimeout(1200)
await page.evaluate((secs) => {
    const { world, camera } = window.__debug, P = world.player, C = world.collision
    const V = P.pos.constructor
    window.__log = []
    const t0 = performance.now()
    const tick = () => {
        const pivot = new V(P.pos.x, P.visualY + 1.55, P.pos.z)
        pivot.add(new V(Math.cos(P.yaw), 0, -Math.sin(P.yaw)).multiplyScalar(0.45))
        const d = camera.position.distanceTo(pivot)
        const dir = new V(Math.sin(P.yaw) * Math.cos(P.pitch), -Math.sin(P.pitch), Math.cos(P.yaw) * Math.cos(P.pitch))
        const hit = null
        const m = null
        window.__log.push({ t: +((performance.now() - t0) / 1000).toFixed(2), d: +d.toFixed(2), vis: P.model.visible, hit: Number.isFinite(P.camBlocked) ? +P.camBlocked.toFixed(2) : null, hp: null, what: m ? `${m.kind}:${m.parent}/${m.name}:${m.mat}` : null, p: [+P.pos.x.toFixed(1), +P.pos.z.toFixed(1)] })
        if (performance.now() - t0 < secs * 1000) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
}, +secs)
const turn = process.argv[5] === 'turn'
await page.keyboard.down('KeyW')
if (turn) {
    await page.waitForTimeout(1500)
    await page.keyboard.up('KeyW')
    for (let i = 0; i < 40; i++) { await page.evaluate(() => { window.__debug.world.player.yawT += 0.08 }); await page.waitForTimeout(60) }
    await page.keyboard.down('KeyD')
    await page.waitForTimeout(+secs * 1000 - 3900)
    await page.keyboard.up('KeyD')
} else {
    await page.waitForTimeout(+secs * 1000 + 200)
}
await page.keyboard.up('KeyW')
const log = await page.evaluate(() => window.__log)
const counts = {}
let pops = 0, hidden = 0
for (let i = 0; i < log.length; i++) {
    if (log[i].what) counts[log[i].what] = (counts[log[i].what] || 0) + 1
    if (i && Math.abs(log[i].d - log[i - 1].d) > 0.5) pops++
    if (!log[i].vis) hidden++
}
console.log('frames', log.length, 'pops(>0.5m/frame)', pops, 'hiddenFrames', hidden)
console.log('hits by source', JSON.stringify(counts, null, 1))
console.log('pos trace', log.filter((_, i) => i % 30 === 0).map(l => l.p.join(',')).join(' '))
console.log('hit points', JSON.stringify(log.filter(l => l.hp).slice(0, 12).map(l => [l.hp, l.what])))
console.log('hit trace', log.filter((_, i) => i % 6 === 0).map(l => l.hit).join(' '))
console.log('blocked trace', log.filter((_, i) => i % 6 === 0).map(l => l.hit ?? '-').join(' '))
console.log('dist trace', log.filter((_, i) => i % 6 === 0).map(l => l.d).join(' '))
await browser.close()
