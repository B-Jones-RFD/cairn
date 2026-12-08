# cairn

Task boards (Trello-style) in the browser. cairn is built to be hosted on an on-prem SharePoint
Subscription Edition site, with SharePoint lists as the store: the built app is static files in the site's
`SiteAssets/cairn/` folder, and it reads and writes the lists through SharePoint's REST API as the
signed-in person. There is no other server.

This is a spike. The app runs in a browser against an in-memory store with sample boards; the SharePoint
adapter comes next.

## Layout

- `src/domain` – ids, fractional positions, board entities and the helpers that order them (pure)
- `src/store` – the `BoardStore` port and `MemoryStore`, the in-memory adapter
- `src/dev` – sample boards for `pnpm dev`
- `src/app` – the tea-set program, its effects and the React views
- `test` – unit, property and store contract tests

## Rules the design depends on

- The app talks to storage only through the `BoardStore` port. Every adapter passes the same contract
  tests.
- The store assigns ids (SharePoint item IDs) and `modified` times; the app never invents them.
- Updates send only the changed fields, so the last write wins per field.
- Nothing is deleted: boards, lists and cards are archived.
- New lists and cards appear once the store has saved them.

## Commands

```sh
pnpm install
pnpm dev        # the app at http://localhost:5173, on MemoryStore with sample boards
pnpm build      # dist/ with relative asset URLs
pnpm test
pnpm typecheck
pnpm format
```
