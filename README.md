# cairn

[![CI](https://github.com/B-Jones-RFD/cairn/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/B-Jones-RFD/cairn/actions/workflows/ci.yml)

Task boards (Trello-style) in the browser. cairn is built to be hosted on an on-prem SharePoint
Subscription Edition site, with SharePoint lists as the store: the built app is static files in the site's
`SiteAssets/cairn/` folder, and it reads and writes the lists through SharePoint's REST API as the
signed-in person. There is no other server.

This is a spike. `pnpm dev` runs the app against an in-memory store with sample boards; a production build
runs against the site's SharePoint lists. A separate setup page creates those lists.

## Layout

- `src/domain` – ids, fractional positions, board entities and the helpers that order them (pure)
- `src/store` – the `BoardStore` port and its two adapters: `MemoryStore` (in memory) and
  `SharePointStore` (the site's lists)
- `src/sharepoint` – the list schema, a same-origin SharePoint REST client, and the setup logic
- `src/dev` – sample boards for `pnpm dev`
- `src/app` – the tea-set program, its effects and the React views
- `src/setup`, `setup/index.html` – the setup page
- `scripts` – the deploy script
- `test` – unit, property and store contract tests

## Rules the design depends on

- The app talks to storage only through the `BoardStore` port. Every adapter passes the same contract
  tests.
- The store assigns ids (SharePoint item IDs) and `modified` times; the app never invents them.
  SharePoint stamps whole seconds, so two writes can share a `modified`: it never goes back, and asking
  for changes since a time may repeat things already seen, never an older version of them.
- Updates send only the changed fields, so the last write wins per field.
- Nothing is deleted: boards, lists and cards are archived.
- New lists and cards appear once the store has saved them.

## Commands

```sh
pnpm install
pnpm dev        # the app at http://localhost:5173, on MemoryStore with sample boards
pnpm build      # the app in dist/app, with relative asset URLs
pnpm build:setup  # the setup page in dist/setup
pnpm deploy:sp app    # upload dist/app to SiteAssets/cairn
pnpm deploy:sp setup  # upload dist/setup to SiteAssets/cairn-setup
pnpm test
pnpm typecheck
pnpm format
```

npm works too: `npm install`, then `npm run <script>` for each (`npm run build:setup`,
`npm run deploy:sp setup`, …). Development uses pnpm, so only `pnpm-lock.yaml` is committed; every
dependency in `package.json` is pinned to an exact version, so npm installs the same direct
dependencies. When you change a dependency, keep it exact (no `^` or `~`).

## Checks

Every push to `main` and every pull request runs `.github/workflows/ci.yml` on GitHub Actions, on Node 22
and 24: `pnpm install --frozen-lockfile`, then `pnpm format:check`, `pnpm typecheck`, `pnpm test`,
`pnpm build` and `pnpm build:setup`, each as its own step. CI uses the pnpm version pinned in
`packageManager`. It doesn't deploy: the SharePoint site isn't reachable from GitHub's runners.

## Setting up a site

cairn keeps its boards in three lists, `CairnBoards`, `CairnLists` and `CairnCards`, and takes board
background images from a Picture Library, `CairnBackgrounds`. The setup page creates them.

1. Copy `.env.example` to `.env` and fill in the site and an account that can write to its Site Assets
   library. Node 22.18 or later.
2. `pnpm build:setup && pnpm deploy:sp setup` (with npm: `npm run build:setup && npm run deploy:sp setup`).
   The script prints the page's URL:
   `<site>/SiteAssets/cairn-setup/index.aspx`.
3. Open it as someone who can manage lists on the site. It shows which lists and fields exist.
   **Create missing** creates whatever isn't there; it never changes a field that exists with the wrong
   type (the page reports it, and fixing it is manual).
4. `pnpm build && pnpm deploy:sp app` (with npm: `npm run build && npm run deploy:sp app`) puts the app at `<site>/SiteAssets/cairn/index.aspx`.

When the app starts it finds its site the same way as the setup page (below), checks that the three lists,
the library and their fields exist, and opens the boards. If anything is missing it says "cairn isn't set up
on this site", names what's missing and links to the setup page. On a site set up before a new field or
the library was added, deploy the setup page, run **Create missing**, then deploy the app.

**Delete lists** sends the three lists, then the library, with everything in them, to the site's recycle
bin. It asks for the site's title first.

### Board backgrounds

Anyone who can edit on the site adds images in SharePoint: upload a JPG or PNG to the **CairnBackgrounds**
library and give it a Title. It shows up in a board's **Background** dialog the next time that opens (the
dialog links to the library), with no deploy. Other file types are ignored. Replacing a file clears its
Title, so set it again; until then the file name is shown. Set **Archived** on an image to retire it: boards
using it go back to no background. Keep images reasonably small: every viewer downloads the full image, and
the dialog marks any over 1 MB.

The page finds its site from the path before `/SiteAssets/`; to point it at another, add
`?web=/sites/other` to its address.
