import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

import { themeHtml } from './theme-html.js'
import { vendorGroups } from './vendor-chunks.js'

// The app. `base: './'` makes the built asset URLs relative, so `dist/app/`
// works from any folder, such as a SharePoint site's `SiteAssets/cairn/`.
// The setup page has its own build: `vite.setup.config.ts`.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), themeHtml()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    outDir: 'dist/app',
    emptyOutDir: true,
    // React, Base UI and dnd-kit in their own chunks, so a deploy that changes
    // only cairn's code leaves their files (and browsers' caches) alone.
    rolldownOptions: {
      output: { codeSplitting: { groups: [...vendorGroups] } },
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
  },
})
