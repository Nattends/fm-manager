import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Tests d'interface (`npm run test:ui`, après `npm run build`) : séparés des tests unitaires, plus lents.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: { include: ['tests/ui/**/*.ui.ts'], testTimeout: 60_000, hookTimeout: 60_000 },
})
