# cairn

Task boards (Trello-style) in the browser, hosted on an on-prem SharePoint Subscription Edition site, with
SharePoint lists as the store. There is no server of our own: the built app is static files served from
the site, and it reads and writes the lists through SharePoint's REST API as the signed-in person.

Status: spike. The domain model, the `BoardStore` port and both adapters are tested. The app (board
list, create a board, lists and cards; editing boards, lists and cards in place and in a card dialog,
members, archive and restore, drag-and-drop to reorder lists and cards, with a drop that finds no short key
rebalancing its container in one `$batch`; removing a member unassigns them from the board's cards; overdue and
due-soon marks, a My cards screen of your cards across boards with an "n due" count on the board list, and board
backgrounds: an image from the site's `TaskBackgrounds` Picture Library or a preset colour, behind the board and as
a board-list thumbnail) runs on `MemoryStore` under `pnpm dev` and on `SharePointStore` in a
production build. A separate setup page checks, creates and deletes the lists and the library. Background images
are read quietly (at start, on entering the board list, on opening the dialog), never in the poll. While the tab is visible, the
board list and an open board poll every 15 s (`src/app/subs.ts`; a board uses `changesSince`); My cards and
the board list's count re-read `myCards` every 60 s, since it reads every board. Both stores
enforce the business rules in `src/store/checks.ts`: assignees must be board members, no cards into archived
lists, and a board keeps at least one member.

## How work arrives

Planning happens outside this repo. Each piece of work comes as a brief in `.briefs/<slug>.md`
(gitignored, never committed). When asked to build a brief:

1. Read the brief and this file. If the brief is unclear, contradicts the code or this file, or is missing
   something you need, ask before writing code.
2. Build only what the brief's scope says. Note anything out of scope you noticed in the brief's
   `## Build notes`, don't do it.
3. Tests come with the code: property tests (fast-check) for anything with algebraic laws, examples for
   specific behaviour, and the contract suite for anything a store adapter does.
4. When done, set the brief's `status` to `built`, list the commands to run (`pnpm format`,
   `pnpm test`, `pnpm typecheck`, and `pnpm build` when the app changed) and stop.

CI (`.github/workflows/ci.yml`) runs the same gate on every push to `main` and every pull request, on Node 22 and
24: `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm build:setup`. Its `CI passed` job is the check a pull
request needs before it can merge.

## Invariants (don't break these)

- **One port, two adapters.** The app only sees `BoardStore` (`src/store/board-store.port.ts`).
  `SharePointStore` (`src/store/sharepoint-store.ts`) backs production. `MemoryStore` is a real adapter,
  not a test double: it backs `pnpm dev` (a localhost dev server can't reach on-prem `/_api` with
  integrated auth) and the contract suite. Every adapter must pass `test/board-store.contract.ts`;
  `SharePointStore` runs it over the fake site in `test/sharepoint/fake-site.ts`.
- **The store assigns ids and times.** Ids are SharePoint item IDs (integers, increasing per list) and
  `modified` is the server's timestamp. The app never invents either.
- **Timestamps are whole seconds.** SharePoint's `Modified` can repeat, so the contract only requires
  that `modified` never goes back. `changesSince` may return repeats (SharePointStore looks 5 s behind
  the cursor) but never an older version; apply changes with "replace when `modified` is newer or
  equal".
- **Updates are field patches.** `update*` sends only the changed fields (SharePoint `MERGE` with
  `If-Match: *`): the last write wins per field.
- **Archive, don't delete.** The port has no delete; archiving is `{ archived: true }`.
- **Creates are not optimistic.** The UI shows a new list or card once the store returns it.
- **Everything read from the store is untrusted.** Adapters decode with the decoders in
  `src/domain/json.ts`; a store failure is a `StoreError` in a `Left`, never a throw or a rejection.

## Layout

- `src/domain` – pure: ids, fractional position keys, the board entities and their view helpers, board backgrounds (`background.ts`), JSON
  decoders. No I/O.
- `src/fp` – `either-t.ts`: an app-side `EitherT` (async steps that can each fail with a `Left`), on trial until
  func-help publishes one.
- `src/store` – the `BoardStore` port, the write checks both adapters share (`checks.ts`),
  `MemoryStore` and `SharePointStore`.
- `src/sharepoint` – `schema.ts` (the three lists, the backgrounds library and their fields, in one place), `client.ts` (the
  same-origin REST client, shared by the setup page and `SharePointStore`) and `setup.ts` (check,
  create, recycle; imported only by the setup page, never by the app).
- `src/theme` – `theme.ts`: the pure theme (System, Light or Dark, saved per browser in `localStorage` under
  `cairn.theme`) and the pre-paint script's source. `theme-html.ts` (repo root) injects that script at the top of
  `<head>` in both builds. The theme lives outside the tea-set programs: `src/app/theme-dom.ts` applies it and
  follows the OS and other tabs, `src/app/theme-window.ts` starts it over `window` in both `main.tsx` files, and
  the board list's `ThemeToggle` reads it with `useSyncExternalStore`.
- `src/brand` – `mark.ts`: the cairn mark's shapes as data and `markSvg`, the one source for the icon
  artwork. `public/favicon.svg` must equal `markSvg('favicon')` (a test checks it).
- `src/dev` – sample data for `pnpm dev`, and its background images (`src/dev/backgrounds/`, SVG fixtures only the dev seed imports).
- `src/app` – the tea-set program (`program.ts`), its subscriptions (`subs.ts`: visibility and the poll timer), its effects over an injected `AppEnv` (the store),
  React views and the entry `main.tsx`, which sets the tab title from `pageTitle(model)` before each render. `main.tsx` picks the store: `MemoryStore` and the seed when
  `import.meta.env.DEV` (imported dynamically, so a production build carries neither), otherwise
  `discoverWeb` → `createClient` → `openSharePointStore`, with a not-set-up screen linking to
  `../cairn-setup/index.aspx` when a list, the library or a `Cairn` field is missing (the open step checks all three). Shared UI components live in `src/app/components/ui`.
- `public/` – the app's static icon files (favicon SVG and ICO, PNG icons) and `manifest.json`, copied
  into `dist/app` as-is with fixed names. `setup/public/` holds the setup page's copies of the two favicons;
  a test keeps them identical to the app's.
- `src/setup` – the setup page: its tea-set program over an injected `SetupEnv`, effects, views and
  `main.tsx`. Its HTML entry is `setup/index.html`; it builds with `vite.setup.config.ts`.
- `src/app` and `src/setup` are type-checked by `tsconfig.app.json` (Bundler resolution, DOM, `@/*`
  alias); everything else by `tsconfig.json`.
- `scripts` – `deploy-sp.ts` (run by Node's type stripping, so relative imports use `.ts`) and the
  pure `plan-deploy.ts` it uses.
- `test` – unit, property and contract tests.

## Builds and deploy

- `pnpm build` writes the app to `dist/app`; `pnpm build:setup` writes the setup page to `dist/setup`.
  Both use relative asset URLs.
- `pnpm deploy:sp app|setup` uploads a build to `SiteAssets/cairn` or `SiteAssets/cairn-setup`, with
  `index.html` renamed to `index.aspx` and uploaded last, then deletes stale files. It reads `.env`
  (see `.env.example`).
- SharePoint field internal names start with `Cairn`; display names stay plain. Change the lists only
  in `src/sharepoint/schema.ts`. Code that reads or writes items names fields through `FIELDS`,
  `LISTS` and `restName` from there, never as hand-written strings (`Id`, `Title` and `Modified` are
  SharePoint's built-ins).

## Conventions

- pnpm for development, but the repo must also work with npm (the deployment machine has only npm).
  Only `pnpm-lock.yaml` is committed, so every dependency in `package.json` is an exact version, no `^`
  or `~`. Scripts stay plain `node`/`vite`/`vitest` commands with nothing pnpm-specific.
- Prettier formats everything (`.prettierrc`): no semicolons, single quotes, 2 spaces, ES5 trailing
  commas. Write code in that style; don't hand-format against it.
- TypeScript, ESM, strict with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`. Imports use
  `.js` extensions.
- `@b-jones-rfd/func-help` for effects and errors: `Either` for decoding and validation, and
  `StoreResult<A>` (`AsyncIO<Either<StoreError, A>>`) for every store call. The domain doesn't throw.
- func-help's `AsyncIO` chains are stack-safe at any depth. `Either` is eager, so recursion through its `bind` is still
  ordinary JavaScript recursion: use a loop or `Either.traverse` for long input.
- `EitherT` (`src/fp/either-t.ts`) is used only in `openSharePointStore` for now. Don't spread it.
- Branded ids from `src/domain/ids.ts`: `BoardId`, `ListId` and `CardId` over item IDs, `MemberId` a
  lowercased work email.
- JSDoc on every export, written for someone new to the code. Mark deferred work with `@TODO:`.
- The UI uses `@b-jones-rfd/tea-set` for the program loop with React as the renderer; keep the domain
  and the store free of both.
