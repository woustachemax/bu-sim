import { chromium } from 'playwright'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
const out = process.argv[2] || 'shots/review/walk_arcade'
const E = [0.9863, 0.1648], F = [-0.1648, 0.9863]
const W = ([u, v]) => [E[0] * u + F[0] * v, E[1] * u + F[1] * v]
const pts = [[-12.2, 12], [-12.2, 0.39], [-12.2, -5.5], [-7.8, -5.5], [-7.8, 0.39], [-7.8, 7]].map(W)
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] })
const tStart = Date.now()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: out + '_tmp', size: { width: 1280, height: 720 } } })
const page = await ctx.newPage()
page.on('pageerror', (e) => console.log('pageerror', e.message))
const [x0, z0] = pts[0], [x1, z1] = pts[1]
await page.goto(`http://localhost:5199/?cam=${x0},0,${z0}&look=${x1},0,${z1}&mode=walk&noui&hour=16.5`)
await page.waitForFunction(() => window.__ready === true && window.__debug?.world?.player?.ready, null, { timeout: 120000 })
await page.waitForTimeout(2500)
const t0 = Date.now()
const lead = (t0 - tStart) / 1000
await page.evaluate((pts) => {
    const { world, camera } = window.__debug, P = world.player, V = P.pos.constructor
    window.__rec = { log: [], i: 1, done: false }
    const R = window.__rec
    const tick = () => {
        const [wx, wz] = pts[R.i]
        if (Math.hypot(wx - P.pos.x, wz - P.pos.z) < 0.9) { R.i++; if (R.i >= pts.length) { R.done = true; return } }
        const [tx, tz] = pts[R.i]
        P.yawT = Math.atan2(-(tx - P.pos.x), -(tz - P.pos.z))
        const pivot = new V(P.pos.x, P.visualY + 1.55, P.pos.z).add(new V(Math.cos(P.yaw), 0, -Math.sin(P.yaw)).multiplyScalar(0.45))
        R.log.push({ d: camera.position.distanceTo(pivot), vis: P.model.visible && P.group.visible, w: R.i, b: P.camBlocked })
        requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
}, pts)
await page.keyboard.down('KeyW')
while (!(await page.evaluate(() => window.__rec.done)) && Date.now() - t0 < 24000) await page.waitForTimeout(200)
await page.keyboard.up('KeyW')
await page.waitForTimeout(1500)
const log = await page.evaluate(() => window.__rec.log)
const secs = (Date.now() - t0) / 1000
await page.close()
const vid = await page.video().path()
await ctx.close(); await browser.close()
fs.renameSync(vid, out + '_raw.webm'); fs.rmSync(out + '_tmp', { recursive: true, force: true })
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', String(Math.max(0, lead - 0.5)), '-i', out + '_raw.webm', '-t', '21', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', out + '.mp4'])
fs.rmSync(out + '_raw.webm')
let pops = 0, maxStep = 0, hidden = 0
for (let i = 1; i < log.length; i++) { const s = Math.abs(log[i].d - log[i - 1].d); maxStep = Math.max(maxStep, s); if (s > 0.25) pops++ }
for (const l of log) if (!l.vis) hidden++
console.log(JSON.stringify({ seconds: +secs.toFixed(1), frames: log.length, waypointsReached: Math.max(...log.map(l => l.w)), pops, maxStepPerFrame: +maxStep.toFixed(3), hiddenFrames: hidden, minDist: +Math.min(...log.map(l => l.d)).toFixed(2), maxDist: +Math.max(...log.map(l => l.d)).toFixed(2) }))
console.log('dist', log.filter((_, i) => i % 20 === 0).map(l => l.d.toFixed(2)).join(' '))
