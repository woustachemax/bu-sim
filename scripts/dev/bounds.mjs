import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { getBounds } from '@gltf-transform/core'
const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(process.argv[2])
for (const n of doc.getRoot().listNodes()) {
  if (!n.getMesh()) continue
  const b = getBounds(n)
  let tris = 0
  for (const p of n.getMesh().listPrimitives()) tris += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3
  console.log(n.getName(), b.min.map(v => v.toFixed(2)), b.max.map(v => v.toFixed(2)), 'tris', tris, n.getMesh().listPrimitives().map(p => p.getMaterial()?.getName()).join(','))
}
