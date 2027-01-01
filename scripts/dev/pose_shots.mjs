import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const name = process.argv[2] || 'pose'
const dir = `shots/${name}`
fs.mkdirSync(dir, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 900, height: 700 } })
page.on('pageerror', (e) => console.log('pageerror', e.message))
const setup = async () => {
    for (let attempt = 0; attempt < 6; attempt++) {
        try {
            await page.goto('http://localhost:5199/?cam=1.5,0,34&look=1.5,0,0&mode=walk&noui&hour=13&freeze')
            await page.waitForFunction(() => window.__ready === true && window.__debug?.world?.player?.ready, null, { timeout: 120000 })
            await page.waitForTimeout(1500)
            await page.evaluate(() => {
                const P = window.__debug.world.player
                P.active = false
                P.group.visible = true
                P.model.visible = true
                P.air = 0
            })
            return
        } catch (e) { console.log('retry', e.message.slice(0, 80)) }
    }
}
await setup()
const files = []
for (const state of ['Idle', 'Walk', 'Run']) {
    for (const phase of [0, 0.25, 0.5, 0.75]) {
        for (const view of ['side', 'front']) {
            let info = null
            for (let k = 0; k < 4 && !info; k++) info = await page.evaluate(({ state, phase, view }) => {
                const { camera, world } = window.__debug
                const P = world.player
                for (const k of ['Idle', 'Walk', 'Run']) { P.actions[k].setEffectiveWeight(k === state ? 1 : 0); P.actions[k].time = P.actions[k].getClip().duration * phase }
                P.restorePose()
                P.mixer.update(0)
                P.model.rotation.y = 0
                P.model.updateMatrixWorld(true)
                const c = P.group.position.clone()
                const off = view === 'side' ? [3.4, 1.0, 0] : [0, 1.0, 3.4]
                camera.position.set(c.x + off[0], c.y + off[1], c.z + off[2])
                camera.fov = 40
                camera.updateProjectionMatrix()
                camera.lookAt(c.x, c.y + 0.9, c.z)
                const feet = ['LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'].map(n => { const b = P.bones[n]; return b ? +(b.getWorldPosition(c.clone()).y - c.y).toFixed(2) : null })
                return { feet }
            }, { state, phase, view }).catch(async () => { await setup(); return null })
            await page.waitForTimeout(250)
            const f = `${dir}/${state}_${phase}_${view}.png`
            await page.screenshot({ path: f, clip: { x: 250, y: 60, width: 400, height: 600 } })
            files.push(f)
            if (info) console.log(state, phase, view, 'foot heights', info.feet.join(' '))
        }
    }
}
await browser.close()
execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
fs = sys.argv[1:]
ims = [Image.open(f) for f in fs]
w, h = ims[0].size
s = 0.5
cols = 8
rows = (len(ims) + cols - 1) // cols
sheet = Image.new('RGB', (int(w * s) * cols, int(h * s) * rows), 'white')
d = ImageDraw.Draw(sheet)
for i, (im, f) in enumerate(zip(ims, fs)):
    x, y = (i % cols) * int(w * s), (i // cols) * int(h * s)
    sheet.paste(im.resize((int(w * s), int(h * s))), (x, y))
    d.text((x + 4, y + 4), f.split('/')[-1][:-4], fill='black')
sheet.save('${dir}/sheet.png')
`, ...files])
console.log('sheet', `${dir}/sheet.png`)
