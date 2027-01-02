import { chromium } from 'playwright'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
export async function record(out, url, run, { secs = 10, headed = true } = {}) {
    const browser = await chromium.launch({ channel: 'chrome', headless: !headed, args: ['--ignore-gpu-blocklist', '--window-size=1280,760'] })
    const tStart = Date.now()
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: out + '_tmp', size: { width: 1280, height: 720 } } })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => console.log('pageerror', e.message))
    await page.goto(url)
    await page.waitForFunction(() => window.__ready === true && (!window.__debug.world.player.active || window.__debug.world.player.ready), null, { timeout: 120000 })
    await page.waitForTimeout(2500)
    const lead = (Date.now() - tStart) / 1000
    const result = await run(page)
    await page.close()
    const vid = await page.video().path()
    await ctx.close(); await browser.close()
    fs.renameSync(vid, out + '_raw.webm'); fs.rmSync(out + '_tmp', { recursive: true, force: true })
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', String(Math.max(0, lead - 0.3)), '-i', out + '_raw.webm', '-t', String(secs), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', out + '.mp4'])
    fs.rmSync(out + '_raw.webm')
    return result
}
