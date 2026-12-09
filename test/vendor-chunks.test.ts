import { describe, expect, it } from 'vitest'
import { vendorChunkOf } from '../vendor-chunks.js'

const pnpm = (pkg: string, version: string, file: string) =>
  `/repo/node_modules/.pnpm/${pkg.replace('/', '+')}@${version}/node_modules/${pkg}/${file}`
const npm = (pkg: string, file: string) => `/repo/node_modules/${pkg}/${file}`

describe('vendorChunkOf', () => {
  it.each([
    [pnpm('react', '19.3.1', 'cjs/react.production.js'), 'react'],
    [
      pnpm('react-dom', '19.3.1', 'cjs/react-dom-client.production.js'),
      'react',
    ],
    [pnpm('scheduler', '0.27.0', 'index.js'), 'react'],
    [pnpm('@base-ui/react', '1.9.0', 'esm/dialog/index.js'), 'base-ui'],
    [pnpm('@floating-ui/dom', '1.7.4', 'dist/floating-ui.dom.mjs'), 'base-ui'],
    [pnpm('@dnd-kit/core', '6.3.1', 'dist/core.esm.js'), 'dnd-kit'],
    [pnpm('@dnd-kit/sortable', '10.0.0', 'dist/sortable.esm.js'), 'dnd-kit'],
    [npm('react', 'index.js'), 'react'],
    [npm('@base-ui/react', 'esm/index.js'), 'base-ui'],
    [npm('@dnd-kit/utilities', 'dist/utilities.esm.js'), 'dnd-kit'],
    ['C:\\repo\\node_modules\\react-dom\\client.js', 'react'],
  ])('puts %s in %s', (id, chunk) => {
    expect(vendorChunkOf(id)).toBe(chunk)
  })

  it.each([
    '/repo/src/app/views/BoardView.tsx',
    '/repo/src/app/react-helpers.ts',
    pnpm('@b-jones-rfd/tea-set', '2.1.1', 'dist/index.js'),
    pnpm('lucide-react', '1.87.0', 'dist/esm/icons/x.js'),
    pnpm('react-remove-scroll', '2.7.1', 'dist/es2015/index.js'),
    pnpm('use-sync-external-store', '1.6.0', 'shim/index.js'),
    pnpm('class-variance-authority', '0.7.1', 'dist/index.mjs'),
  ])('leaves %s with the app code', (id) => {
    expect(vendorChunkOf(id)).toBeUndefined()
  })
})
