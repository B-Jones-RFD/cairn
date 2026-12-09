/**
 * The vendor chunk groups both builds use (`vite.config.ts` and
 * `vite.setup.config.ts`), as Rolldown `output.codeSplitting.groups`.
 *
 * Each library family gets its own chunk, so its file name (and hash) only
 * changes when that library's version changes. A deploy that changes only
 * cairn's own code then leaves these files as they were, and browsers keep
 * them cached. Everything else in `node_modules` stays with the app code.
 *
 * The patterns match the last `node_modules/<name>/` in a module id, so they
 * work for pnpm's `.pnpm/<name>@<version>/node_modules/<name>/` paths as well
 * as npm's flat ones. Priorities differ, so a module lands in one group only.
 *
 * @module
 */

/** One vendor group: its chunk name, the module ids it takes, and its rank. */
export interface VendorGroup {
  /** The chunk's name, used for `[name]` in the output file name. */
  readonly name: string
  /** Matches the module ids that go into this chunk. */
  readonly test: RegExp
  /** Higher wins when more than one group could take a module. */
  readonly priority: number
}

/** React, Base UI (with Floating UI) and dnd-kit, highest priority first. */
export const vendorGroups: readonly VendorGroup[] = [
  {
    name: 'react',
    test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
    priority: 30,
  },
  {
    name: 'base-ui',
    test: /[\\/]node_modules[\\/](@base-ui|@floating-ui)[\\/]/,
    priority: 20,
  },
  {
    name: 'dnd-kit',
    test: /[\\/]node_modules[\\/]@dnd-kit[\\/]/,
    priority: 10,
  },
]

/**
 * The name of the vendor chunk a module id goes into, or `undefined` when it
 * stays with the app code. Mirrors Rolldown's choice: the highest priority
 * group whose `test` matches.
 */
export const vendorChunkOf = (id: string): string | undefined =>
  vendorGroups
    .filter((g) => g.test.test(id))
    .toSorted((a, b) => b.priority - a.priority)[0]?.name
