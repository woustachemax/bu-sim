export default {
    root: 'src/',
    publicDir: '../static/',
    server: { host: true, open: false },
    optimizeDeps: { exclude: ['three-mesh-bvh'] },
    worker: { format: 'es' },
    build: { outDir: '../dist', emptyOutDir: true, sourcemap: true },
}
