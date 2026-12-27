import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Ship only the offline player. Do not inherit the website's public directory,
// environment variables, analytics injections or generated SEO pages.
const assets = ['covers/competitive-sudoku.webp', 'covers/stack-tower.webp', 'font-licenses.txt']

export default defineConfig({
  envDir: false,
  publicDir: false,
  envPrefix: 'DERASARIUM_OFFLINE_PUBLIC_',
  build: { target: ['chrome108', 'safari15.4'] },
  plugins: [react(), {
    name: 'derasarium-offline-assets',
    buildStart() {
      for (const fileName of assets) {
        const url = new URL('../client/public/' + fileName, import.meta.url)
        this.emitFile({ type: 'asset', fileName, source: readFileSync(url) })
      }
    },
    generateBundle(_options, output) {
      for (const chunk of Object.values(output)) {
        if (chunk.type !== 'chunk') continue
        for (const moduleId of chunk.moduleIds) {
          const id = moduleId.replaceAll('\\', '/')
          if (/\/packages\/(?:server\/|client\/src\/(?:admin|auth|support|invites|pages)\/)/.test(id)
            || /\/client\/src\/matchmaking\/(?!lobbyState\.ts$)/.test(id)
            || /\/client\/src\/lib\/(api|activity|turnstile|referralAttribution)\./.test(id)
            || /\/node_modules\/(socket.io-client|engine.io-client)\//.test(id)) {
            this.error('Online dependency reached the offline player: ' + id)
          }
        }
      }
    },
  }],
})
