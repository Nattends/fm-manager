import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    // Réutilise les workers entre fichiers : ~800ms de gain sur 38 fichiers.
    // Les tests n'ont pas d'état partagé entre fichiers (pas de localStorage mocké globalement).
    isolate: false,
  },
})
