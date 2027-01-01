import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
const doc = await io.read(process.argv[2])
const r = doc.getRoot()
console.log('materials', r.listMaterials().map(m => `${m.getName()}${m.getBaseColorTexture() ? '[tex ' + m.getBaseColorTexture().getName() + ' ' + m.getBaseColorTexture().getSize() + ']' : ''} alpha=${m.getAlphaMode()} cut=${m.getAlphaCutoff()} ds=${m.getDoubleSided()}`).join('\n'))
console.log('textures', r.listTextures().length, r.listTextures().map(t => t.getName() + ':' + t.getMimeType() + ':' + t.getSize()).slice(0, 40).join(' '))
const filt = process.argv[3]
const seen = new Map()
for (const n of r.listNodes()) {
  const name = n.getName()
  const key = name.replace(/[._]?\d+$/, '')
  if (filt && !new RegExp(filt).test(name)) continue
  seen.set(key, (seen.get(key) || 0) + 1)
}
console.log([...seen].sort((a,b)=>b[1]-a[1]).slice(0, 80).map(([k,v]) => k + ':' + v).join('  '))
console.log('extensions', r.listExtensionsUsed().map(e => e.extensionName))
