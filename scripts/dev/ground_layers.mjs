import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
const doc = await io.read(process.argv[2])
const re = new RegExp(process.argv[3] || '^(roads|parks|rail|beach|stops|ground|bridge|railbridge|buildings|windows|dominos)')
for (const n of doc.getRoot().listNodes()) {
  if (!re.test(n.getName()) || !n.getMesh()) continue
  const m = n.getWorldMatrix()
  for (const p of n.getMesh().listPrimitives()) {
    const a = p.getAttribute('POSITION'); const P = a.getArray()
    let lo = Infinity, hi = -Infinity
    for (let i = 1; i < P.length; i += 3) { const y = m[1]*P[i-1]+m[5]*P[i]+m[9]*P[i+1]+m[13]; lo = Math.min(lo, y); hi = Math.max(hi, y) }
    console.log(n.getName().padEnd(28), (p.getMaterial()?.getName()||'').padEnd(16), String(a.getCount()).padStart(8), lo.toFixed(3), hi.toFixed(3), p.getAttribute('TEXCOORD_0') ? 'uv' : '')
  }
}
