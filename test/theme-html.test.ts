import type { IndexHtmlTransformContext } from 'vite'
import { describe, expect, it } from 'vitest'
import { themeHtml } from '../theme-html.js'
import { noFlashScript } from '../src/theme/theme.js'

const page = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="stylesheet" href="./assets/index.css" />
  </head>
  <body><div id="root"></div></body>
</html>`

describe('themeHtml', () => {
  it('puts the pre-paint script first in <head>', async () => {
    const hook = themeHtml().transformIndexHtml
    if (typeof hook !== 'function') throw new Error('expected a plain hook')
    const html = await hook.call(
      undefined as never,
      page,
      {} as IndexHtmlTransformContext
    )
    if (typeof html !== 'string') throw new Error('expected an HTML string')
    const head = html.slice(html.indexOf('<head>') + '<head>'.length)
    expect(
      head.trimStart().startsWith(`<script>${noFlashScript()}</script>`)
    ).toBe(true)
    expect(html.match(/<script>/g)).toHaveLength(1)
  })
})
