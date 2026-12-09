import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

import { themeHtml } from './theme-html.js'
import { vendorGroups } from './vendor-chunks.js'

// The setup page (`pnpm build:setup`): its own entry, `setup/index.html`, and
// its own output, `dist/setup/`, so the app bundle never carries setup code.
// Relative asset URLs, as for the app, for `SiteAssets/cairn-setup/`.
export default defineConfig({
  root: fileURLToPath(new URL('./setup', import.meta.url)),
  base: './',
  // `setup/public/`: the setup page's own copies of the favicon files.
  publicDir: 'public',
  plugins: [react(), tailwindcss(), themeHtml()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    outDir: fileURLToPath(new URL('./dist/setup', import.meta.url)),
    emptyOutDir: true,
    // The app's vendor groups, for the same file names. The setup page has no
    // dnd-kit, so that group simply makes no chunk here.
    rolldownOptions: {
      output: { codeSplitting: { groups: [...vendorGroups] } },
    },
  },
})
