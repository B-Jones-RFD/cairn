/**
 * What a deploy does, worked out without touching SharePoint, so it can be
 * tested: which files to upload, in which order, and which remote files are
 * stale.
 *
 * @module
 */

/** One file to upload: its path in the build, and the path it gets on the site. */
export type Upload = {
  /** Relative to the build folder, with `/` separators (`assets/index-abc.js`). */
  readonly local: string
  /** Relative to the target folder on the site. */
  readonly remote: string
}

/** The ordered work of one deploy. */
export type DeployPlan = {
  /** Every build file, assets first and the page (`index.aspx`) last. */
  readonly uploads: readonly Upload[]
  /** Remote files the build no longer has, to delete after every upload. */
  readonly deletes: readonly string[]
}

/** The page's name in the build, and on the site (where `.aspx` is served as a page). */
const PAGE = 'index.html'
const SERVED_PAGE = 'index.aspx'

/** SharePoint URLs ignore case, so a file differing only in case is the same file. */
const key = (path: string): string => path.toLowerCase()

/**
 * Plan a deploy of the build files `local` over the files `remote` already
 * in the target folder (both relative, `/`-separated).
 *
 * The top-level `index.html` is uploaded as `index.aspx`, after every other
 * file, so the live page never points at assets that aren't there yet. Any
 * remote file that no upload replaces is stale and deleted, after the uploads.
 */
export const planDeploy = (
  local: readonly string[],
  remote: readonly string[]
): DeployPlan => {
  const toUpload = (file: string): Upload => ({
    local: file,
    remote: file === PAGE ? SERVED_PAGE : file,
  })
  const assets = local
    .filter((f) => f !== PAGE)
    .toSorted()
    .map(toUpload)
  const page = local.includes(PAGE) ? [toUpload(PAGE)] : []
  const uploads = [...assets, ...page]
  const kept = new Set(uploads.map((u) => key(u.remote)))
  const deletes = remote.filter((f) => !kept.has(key(f))).toSorted()
  return { uploads, deletes }
}
