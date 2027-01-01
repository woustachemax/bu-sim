import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
await page.goto('http://localhost:5199/?cam=1.5,0,34&look=1.5,0,0&mode=walk&hour=18.75&freeze')
await page.waitForFunction(() => window.__ready === true && window.__debug.world.player.ready, null, { timeout: 120000 })
const hold = async (keys, ms) => { await page.evaluate((k) => { const P = window.__debug.world.player; for (const x of k) P.keys[x] = true }, keys); await page.waitForTimeout(ms) }
const release = () => page.evaluate(() => { window.__debug.world.player.keys = {} })
const state = () => page.evaluate(() => { const P = window.__debug.world.player; return { pos: P.pos.toArray().map(v => +v.toFixed(2)), facing: +P.facing.toFixed(2), yaw: +P.yaw.toFixed(2), modelYaw: +P.model.rotation.y.toFixed(2), cam: window.__debug.camera.position.toArray().map(v => +v.toFixed(2)) } })
console.log('start', JSON.stringify(await state()))
await hold(['KeyW'], 1200); await page.screenshot({ path: 'shots/s4_forward.png' }); console.log('forward', JSON.stringify(await state())); await release(); await page.waitForTimeout(500)
await hold(['KeyW', 'ShiftLeft'], 1000); await page.screenshot({ path: 'shots/s4_run.png' }); console.log('run', JSON.stringify(await state())); await release(); await page.waitForTimeout(400)
await hold(['KeyS'], 1000); console.log('back', JSON.stringify(await state())); await release()
await page.evaluate(() => { window.__debug.world.player.wantJump = true; window.__debug.world.player.keys.KeyW = true }); await page.waitForTimeout(250); await page.screenshot({ path: 'shots/s4_jump.png' }); console.log('jump', JSON.stringify(await state()))
await browser.close()
