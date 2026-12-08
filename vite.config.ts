import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// The app. `base: './'` makes the built asset URLs relative, so `dist/app/`
// works from any folder, such as a SharePoint site's `SiteAssets/cairn/`.
// The setup page has its own build: `vite.setup.config.ts`.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    outDir: 'dist/app',
    emptyOutDir: true,
  },
  test: {
    include: ['test/**/*.test.ts'],
  },
})
