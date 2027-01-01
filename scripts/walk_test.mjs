import { chromium } from 'playwright'
import fs from 'node:fs'

const ROUTES = {
    bridge: { start: [1.5, 34], look: [-40, 20], shots: { 3: 'comm_ave_west', 6: 'bu_bridge_ramp', 8: 'bu_bridge_deck' },
        pts: [[-15, 44], [-100, 30], [-185, 17], [-260, 4], [-330, -6], [-350, -30], [-352, -80], [-346, -180], [-338, -280]] },
    fenway: { start: [1.5, 34], look: [60, 60], shots: { 4: 'comm_ave_east', 8: 'kenmore', 11: 'fenway_lansdowne' },
        pts: [[10, 44], [124, 80], [303, 110], [388, 124], [607, 160], [694, 174], [760, 190], [768, 230], [745, 262], [700, 320], [662, 372], [700, 386]] },
}

const which = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(ROUTES)
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] })
const report = {}
for (const name of which) {
    const R = ROUTES[name]
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    await page.goto(`http://localhost:5199/?cam=${R.start[0]},0,${R.start[1]}&look=${R.look[0]},0,${R.look[1]}&mode=walk&hour=18.75&ui`)
    await page.waitForFunction(() => window.__ready === true && window.__debug.world.player.ready, null, { timeout: 120000 })
    await page.evaluate((pts) => {
        const w = window.__debug.world, P = w.player
        const st = window.__walk = { i: 0, done: false, stuck: [], fps: [], spikes: 0, last: performance.now(), lastMove: performance.now(), lastPos: P.pos.clone(), captions: new Set(), popins: 0, t0: performance.now(), jumps: 0, airborneMax: 0 }
        const loop = () => {
            if (st.done) return
            const now = performance.now(), dt = now - st.last
            st.last = now
            st.fps.push(dt)
            if (dt > 50) st.spikes++
            const target = pts[st.i]
            const dx = target[0] - P.pos.x, dz = target[1] - P.pos.z, d = Math.hypot(dx, dz)
            P.yawT = Math.atan2(-dx, -dz)
            P.keys.KeyW = true
            P.keys.ShiftLeft = true
            if (d < 3.5) { st.i++; if (st.i >= pts.length) { st.done = true; P.keys = {}; return } }
            if (P.pos.distanceTo(st.lastPos) > 1.2) { st.lastPos.copy(P.pos); st.lastMove = now }
            else if (now - st.lastMove > 2500) {
                st.stuck.push({ at: P.pos.toArray().map(v => +v.toFixed(1)), wp: st.i })
                P.wantJump = true; st.jumps++
                const side = st.stuck.length % 2 ? 1 : -1
                P.yawT += side * 1.2
                st.lastMove = now
            }
            const cap = document.querySelector('#placeCaption')?.textContent
            if (cap) st.captions.add(cap)
            for (const t of w.streamer.tiles) if (!t.always && t.state !== 'loaded' && w.streamer._dist(t, P.pos) < 120) st.popins++
            requestAnimationFrame(loop)
        }
        requestAnimationFrame(loop)
    }, R.pts)
    const shotsTaken = new Set()
    let idx = -1
    const t0 = Date.now()
    while (true) {
        await page.waitForTimeout(400)
        const s = await page.evaluate(() => ({ i: window.__walk.i, done: window.__walk.done, pos: window.__debug.world.player.pos.toArray().map(v => +v.toFixed(1)), ground: window.__debug.world.player.onGround }))
        if (s.i !== idx) { idx = s.i; process.stdout.write(`${name} wp ${s.i}/${R.pts.length} at ${s.pos.join(',')}\n`) }
        const key = Object.keys(R.shots).find(k => +k === s.i && !shotsTaken.has(k))
        if (key) { shotsTaken.add(key); await page.waitForTimeout(300); await page.screenshot({ path: `shots/walk_${R.shots[key]}.png` }) }
        if (s.done || Date.now() - t0 > 420000) break
    }
    const res = await page.evaluate(() => {
        const st = window.__walk, f = st.fps.slice(30)
        const avg = f.reduce((a, b) => a + b, 0) / f.length
        const sorted = f.slice().sort((a, b) => a - b)
        return { done: st.done, seconds: +((performance.now() - st.t0) / 1000).toFixed(1), avgFps: +(1000 / avg).toFixed(1), p1LowFps: +(1000 / sorted[Math.floor(sorted.length * 0.99)]).toFixed(1), spikes: st.spikes, stuck: st.stuck, popinFrames: st.popins, captions: [...st.captions], end: window.__debug.world.player.pos.toArray().map(v => +v.toFixed(1)) }
    })
    await page.screenshot({ path: `shots/walk_${name}_end.png` })
    res.errors = errors.slice(0, 5)
    report[name] = res
    console.log(name, JSON.stringify(res))
    await page.close()
}
fs.writeFileSync('shots/walk_report.json', JSON.stringify(report, null, 1))
await browser.close()
