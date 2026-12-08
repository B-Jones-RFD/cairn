# cairn

Task boards (Trello-style) in the browser, hosted on an on-prem SharePoint Subscription Edition site, with
SharePoint lists as the store. There is no server of our own: the built app is static files served from
the site, and it reads and writes the lists through SharePoint's REST API as the signed-in person.

Status: spike. The domain model, the `BoardStore` port and its in-memory adapter are tested; the app
(board list, create a board, lists and cards) runs in a browser on `MemoryStore`. The list schema, a
same-origin SharePoint REST client and a separate setup page (check, create, delete the lists) exist; the
SharePoint adapter comes next.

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

## Invariants (don't break these)

- **One port, two adapters.** The app only sees `BoardStore` (`src/store/board-store.port.ts`).
  `MemoryStore` is a real adapter, not a test double: it backs `pnpm dev` (a localhost dev server can't
  reach on-prem `/_api` with integrated auth) and the contract suite. Every adapter must pass
  `test/board-store.contract.ts`.
- **The store assigns ids and times.** Ids are SharePoint item IDs (integers, increasing per list) and
  `modified` is the server's timestamp. The app never invents either.
- **Updates are field patches.** `update*` sends only the changed fields (SharePoint `MERGE` with
  `If-Match: *`): the last write wins per field.
- **Archive, don't delete.** The port has no delete; archiving is `{ archived: true }`.
- **Creates are not optimistic.** The UI shows a new list or card once the store returns it.
- **Everything read from the store is untrusted.** Adapters decode with the decoders in
  `src/domain/json.ts`; a store failure is a `StoreError` in a `Left`, never a throw or a rejection.

## Layout

- `src/domain` – pure: ids, fractional position keys, the board entities and their view helpers, JSON
  decoders. No I/O.
- `src/store` – the `BoardStore` port and `MemoryStore`.
- `src/sharepoint` – `schema.ts` (the three lists and their fields, in one place), `client.ts` (the
  same-origin REST client, shared by the setup page and the coming `SharePointStore`) and `setup.ts`
  (check, create, recycle; imported only by the setup page, never by the app).
- `src/dev` – sample data for `pnpm dev`.
- `src/app` – the tea-set program (`program.ts`), its effects over an injected `AppEnv` (the store),
  React views and the entry `main.tsx`. Shared UI components live in `src/app/components/ui`.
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
  in `src/sharepoint/schema.ts`.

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
- func-help 0.7.0 is not stack-safe for long `bind` chains: keep long or recursive work (polling,
  paging) as plain loops, not chains of `AsyncIO` binds.
- Branded ids from `src/domain/ids.ts`: `BoardId`, `ListId` and `CardId` over item IDs, `MemberId` a
  lowercased work email.
- JSDoc on every export, written for someone new to the code. Mark deferred work with `@TODO:`.
- The UI uses `@b-jones-rfd/tea-set` for the program loop with React as the renderer; keep the domain
  and the store free of both.
