import { createRequire } from 'module'
const r = createRequire(process.cwd() + '/package.json')
const { NodeIO } = r('@gltf-transform/core'), { ALL_EXTENSIONS } = r('@gltf-transform/extensions'), { MeshoptDecoder } = r('meshoptimizer')
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
await MeshoptDecoder.ready
const doc = await io.read('static/tiles/t_-1_0.glb')
for (const n of doc.getRoot().listNodes()) {
  const m = n.getMesh(); if (!m || n.getExtras().kind !== 'osmb') continue
  const W = n.getWorldMatrix()
  for (const p of m.listPrimitives()) {
    const P = p.getAttribute('POSITION'), I = p.getIndices(), v = [], c = []
    let flat = 0, area = 0, ymin = 1e9, ymax = -1e9
    for (let t = 0; t < I.getCount(); t += 3) {
      const q = [0,1,2].map(k => { P.getElement(I.getScalar(t+k), c); return [0,1,2].map(j => W[j]*c[0]+W[4+j]*c[1]+W[8+j]*c[2]+W[12+j]) })
      const u = q[1].map((x,j)=>x-q[0][j]), w = q[2].map((x,j)=>x-q[0][j])
      const N = [u[1]*w[2]-u[2]*w[1], u[2]*w[0]-u[0]*w[2], u[0]*w[1]-u[1]*w[0]], l = Math.hypot(...N)
      for (const x of q) { ymin = Math.min(ymin,x[1]); ymax = Math.max(ymax,x[1]) }
      if (l > 0 && Math.abs(N[1])/l > 0.7) { flat++; area += l/2 }
    }
    console.log(p.getMaterial().getName(), 'tris', I.getCount()/3, 'flat', flat, 'flatArea', area|0, 'y', ymin.toFixed(1), ymax.toFixed(1))
  }
}
