import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] })
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } })
page.on('pageerror', (e) => console.log('pageerror', e.message))
await page.goto('http://localhost:5199/?cam=-14,0,40&look=-14,0,0&mode=walk&noui&hour=13')
await page.waitForFunction(() => window.__ready === true && window.__debug?.world?.player?.ready, null, { timeout: 120000 })
await page.mouse.click(500, 350)
await page.waitForTimeout(2500)
const r = await page.evaluate(async () => {
    const A = window.__debug.world.ambience
    const an = A.ctx.createAnalyser(); an.fftSize = 2048; A.master.connect(an)
    const rms = async () => { await new Promise(r => setTimeout(r, 900)); const b = new Float32Array(an.fftSize); an.getFloatTimeDomainData(b); return +Math.sqrt(b.reduce((s, v) => s + v * v, 0) / b.length).toFixed(4) }
    const out = { state: A.ctx.state, traffic: +A.trafficG.gain.value.toFixed(3), rmsNearComm: await rms() }
    window.__debug.world.player.spawn(-20, -120, null, 0)
    await new Promise(r => setTimeout(r, 3000))
    out.trafficBeach = +A.trafficG.gain.value.toFixed(3); out.rmsBeach = await rms()
    A.toggle(); await new Promise(r => setTimeout(r, 1500)); out.rmsMuted = await rms(); A.toggle()
    return out
})
console.log(JSON.stringify(r))
await browser.close()
