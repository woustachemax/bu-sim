import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
import fs from 'node:fs'
await MeshoptDecoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
const m = JSON.parse(fs.readFileSync('static/tiles/manifest.json'))
const tot = {}, bytesTex = {}
for (const t of m.tiles) {
  const doc = await io.read('static/tiles/' + t.file)
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    const n = p.getIndices() ? p.getIndices().getCount() / 3 : p.getAttribute('POSITION').getCount() / 3
    const k = mesh.getName() + ':' + p.getMaterial().getName()
    tot[k] = (tot[k] || 0) + n
  }
  for (const tx of doc.getRoot().listTextures()) bytesTex[tx.getName()] = (bytesTex[tx.getName()] || 0) + tx.getImage().byteLength
}
Object.entries(tot).sort((a, b) => b[1] - a[1]).slice(0, 18).forEach(([k, v]) => console.log(String(Math.round(v)).padStart(9), k))
console.log('texture bytes across tiles (MB):', Object.fromEntries(Object.entries(bytesTex).map(([k, v]) => [k, +(v / 1e6).toFixed(1)])))
