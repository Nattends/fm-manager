import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

/**
 * Module `virtual:changelog` : les tags annotés vX.Y.Z (nom, date, message) lus dans git au build,
 * mis en forme par `buildChangelog` (src/domain/changelog.ts) pour Settings › Version history.
 * La CI récupère tous les tags (release.yml : fetch-depth 0). Sans git : liste vide.
 */
function changelog(): Plugin {
  const id = 'virtual:changelog'
  return {
    name: 'fm27-changelog',
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    load(resolved) {
      if (resolved !== `\0${id}`) return
      let tags: { tag: string; date: string; message: string }[] = []
      try {
        const out = execFileSync('git', ['for-each-ref', '--format=%(refname:short)%1f%(creatordate:short)%1f%(contents)%1e', 'refs/tags/v*'],
          { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
        tags = out.split('\x1e').map((r) => r.replace(/^\s+/, '').split('\x1f'))
          .filter((f) => f.length === 3).map(([tag, date, message]) => ({ tag, date, message }))
      } catch (e) {
        this.warn(`historique des versions indisponible : ${String(e)}`)
      }
      return `export default ${JSON.stringify(tags)}`
    },
  }
}

// https://vite.dev/config/ — port fixe attendu par Tauri (devUrl)
export default defineConfig({
  plugins: [react(), tailwindcss(), changelog()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: {
    // Sépare les vendors du code applicatif pour un meilleur cache long terme
    // et des chunks sous la limite d'alerte de 500 kB.
    rollupOptions: {
      output: {
        manualChunks(id: string): string | undefined {
          if (id.includes('node_modules')) {
            if (id.includes('react-dom') || id.includes('/react/')) return 'vendor-react'
            if (id.includes('@tanstack/react-table')) return 'vendor-table'
            if (id.includes('@dnd-kit')) return 'vendor-dnd'
            if (id.includes('radix-ui')) return 'vendor-radix'
            if (id.includes('@tauri-apps')) return 'vendor-tauri'
            if (id.includes('lucide-react')) return 'vendor-icons'
            return 'vendor-misc'
          }
          return undefined
        },
      },
    },
    // Ajuste la limite d'alerte (les chunks vendors peuvent dépasser 500 kB)
    chunkSizeWarningLimit: 600,
  },
})
