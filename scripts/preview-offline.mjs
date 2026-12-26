import { build, preview } from 'vite'

const config = { build: { outDir: '.local-data/test-preview' } }
await build(config)
await preview({ ...config, preview: { host: '127.0.0.1', port: 4173, strictPort: true } })
