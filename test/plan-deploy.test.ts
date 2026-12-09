import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { planDeploy } from '../scripts/plan-deploy.js'

describe('planDeploy', () => {
  it('uploads assets first and index.html last, as index.aspx', () => {
    const plan = planDeploy(
      ['index.html', 'assets/index-b.css', 'assets/index-a.js', 'favicon.svg'],
      []
    )
    expect(plan.uploads).toEqual([
      { local: 'assets/index-a.js', remote: 'assets/index-a.js' },
      { local: 'assets/index-b.css', remote: 'assets/index-b.css' },
      { local: 'favicon.svg', remote: 'favicon.svg' },
      { local: 'index.html', remote: 'index.aspx' },
    ])
    expect(plan.deletes).toEqual([])
  })

  it('uploads root-level files, such as the icons and the manifest, before the page', () => {
    const plan = planDeploy(
      [
        'index.html',
        'manifest.json',
        'assets/index-a.js',
        'favicon.svg',
        'favicon.ico',
      ],
      []
    )
    expect(plan.uploads.map((u) => u.remote)).toEqual([
      'assets/index-a.js',
      'favicon.ico',
      'favicon.svg',
      'manifest.json',
      'index.aspx',
    ])
  })

  it('deletes only remote files the build no longer has', () => {
    const plan = planDeploy(
      ['index.html', 'assets/index-new.js'],
      ['index.aspx', 'assets/index-old.js', 'assets/index-new.js', 'index.html']
    )
    expect(plan.deletes).toEqual(['assets/index-old.js', 'index.html'])
  })

  it('uploads several chunks before the page and deletes only stale ones', () => {
    const plan = planDeploy(
      [
        'index.html',
        'assets/index-a2.js',
        'assets/react-r1.js',
        'assets/base-ui-b1.js',
        'assets/dnd-kit-d1.js',
        'assets/BoardView-v2.js',
        'assets/index-c2.css',
      ],
      [
        'index.aspx',
        'assets/index-a1.js',
        'assets/react-r1.js',
        'assets/base-ui-b1.js',
        'assets/dnd-kit-d1.js',
        'assets/BoardView-v1.js',
        'assets/index-c1.css',
      ]
    )
    expect(plan.uploads.map((u) => u.remote)).toEqual([
      'assets/BoardView-v2.js',
      'assets/base-ui-b1.js',
      'assets/dnd-kit-d1.js',
      'assets/index-a2.js',
      'assets/index-c2.css',
      'assets/react-r1.js',
      'index.aspx',
    ])
    expect(plan.deletes).toEqual([
      'assets/BoardView-v1.js',
      'assets/index-a1.js',
      'assets/index-c1.css',
    ])
  })

  it('treats paths differing only in case as the same file', () => {
    const plan = planDeploy(['index.html'], ['Index.aspx'])
    expect(plan.deletes).toEqual([])
  })

  it('renames only the top-level index.html', () => {
    expect(planDeploy(['docs/index.html'], []).uploads).toEqual([
      { local: 'docs/index.html', remote: 'docs/index.html' },
    ])
  })

  const name = fc.stringMatching(/^[a-z0-9-]{1,8}\.(js|css|svg)$/)
  const path = fc.oneof(
    name,
    name.map((n) => `assets/${n}`)
  )
  const build = fc
    .uniqueArray(path)
    .chain((files) =>
      fc.boolean().map((page) => (page ? [...files, 'index.html'] : files))
    )

  it('uploads every build file once, the page last, and never deletes an upload', () => {
    fc.assert(
      fc.property(
        build,
        fc.array(fc.oneof(path, fc.constant('index.aspx'))),
        (local, remote) => {
          const plan = planDeploy(local, remote)
          expect(plan.uploads.map((u) => u.local).toSorted()).toEqual(
            [...local].toSorted()
          )
          if (local.includes('index.html'))
            expect(plan.uploads.at(-1)?.remote).toBe('index.aspx')
          const uploaded = new Set(plan.uploads.map((u) => u.remote))
          for (const d of plan.deletes) expect(uploaded.has(d)).toBe(false)
          for (const r of remote)
            expect(uploaded.has(r) || plan.deletes.includes(r)).toBe(true)
        }
      )
    )
  })
})
