import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
export const BLOCKS = {
    west_campus: [-1320, -360, -880, 80],
    bu_bridge: [-900, -260, -480, 160],
    bay_state_west: [-500, -200, -150, 150],
    marsh: [-150, -150, 200, 200],
    cds_warren: [150, -60, 500, 290],
    questrom: [480, -40, 820, 300],
    kenmore: [760, 0, 1100, 340],
}
const only = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--ignore-gpu-blocklist', '--window-size=1200,1240'] })
const page = await browser.newPage({ viewport: { width: 1200, height: 1200 } })
for (const [name, [x0, z0, x1, z1]] of Object.entries(BLOCKS)) {
    if (only.length && !only.includes(name)) continue
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, half = Math.max(x1 - x0, z1 - z0) / 2
    await page.goto(`http://localhost:5199/?cam=${cx},1500,${cz + 0.01}&look=${cx},0,${cz}&noui&hour=12.5&freeze`)
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 })
    await page.evaluate(({ cx, cz, half }) => {
        const { camera, world } = window.__debug
        const h = 2400
        camera.up.set(0, 0, -1)
        camera.fov = 2 * Math.atan(half / h) * 180 / Math.PI
        camera.far = 8000
        camera.aspect = 1
        camera.updateProjectionMatrix()
        window.__pin = () => { camera.position.set(cx, h, cz); camera.up.set(0, 0, -1); camera.lookAt(cx, 0, cz) }
        world.streamer.preload(new camera.position.constructor(cx, 0, cz), 700)
        const loop = () => { window.__pin(); requestAnimationFrame(loop) }
        loop()
    }, { cx, cz, half })
    await page.waitForTimeout(9000)
    await page.screenshot({ path: `.work/imagery/${name}_sim.png` })
    execFileSync('python3', ['scripts/dev/imagery.py', String(x0), String(z0), String(x1), String(z1), `.work/imagery/${name}_real.png`])
    execFileSync('python3', ['-c', `
from PIL import Image, ImageDraw
a = Image.open('.work/imagery/${name}_real.png').convert('RGB'); b = Image.open('.work/imagery/${name}_sim.png').convert('RGB')
w = 900; a = a.resize((w, int(w * a.size[1] / a.size[0]))); b = b.resize((w, int(w * b.size[1] / b.size[0])))
s = Image.new('RGB', (w * 2 + 10, max(a.size[1], b.size[1])), 'white'); s.paste(a, (0, 0)); s.paste(b, (w + 10, 0))
d = ImageDraw.Draw(s); d.text((8, 8), 'MassGIS 2025', fill='yellow'); d.text((w + 18, 8), 'simulator', fill='yellow')
s.save('shots/review/s6_compare_${name}.png')`])
    console.log('done', name)
}
await browser.close()
