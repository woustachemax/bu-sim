import { chromium } from 'playwright'
const q = process.argv[2] || 'cam=-30,1.7,60&look=10,8,-10&mode=walk'
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
page.on('response', (r) => r.status() >= 400 && console.log('http', r.status(), r.url()))
page.on('console', (m) => /error|warn/i.test(m.type()) && console.log(m.type(), m.text().slice(0, 300)))
page.on('pageerror', (e) => console.log('pageerror', e.message))
await page.goto('http://localhost:5199/?' + q)
await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 })
if (process.argv[3]) console.log(await page.evaluate(process.argv[3]))
await browser.close()
