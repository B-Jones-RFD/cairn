# cairn

Local-first task boards (Trello-style) for Mac and Windows, with no server. A board lives in a shared
folder (a shared OneDrive folder today). Each device appends its own operations to its own log files in
that folder and reads everyone else's; the board is a deterministic fold over all operations.

Status: spike. The domain model and folder sync are tested; a Tauri app (profile, create/join, lists
and cards, Sync now) runs on top of them.

## How work arrives

Planning happens outside this repo. Each piece of work comes as a brief in `.briefs/<slug>.md`
(gitignored, never committed). When asked to build a brief:

1. Read the brief and this file. If the brief is unclear, contradicts the code or this file, or is missing
   something you need, ask before writing code.
2. Build only what the brief's scope says. Note anything out of scope you noticed in the brief's
   `## Build notes`, don't do it.
3. Tests come with the code: property tests (fast-check) for anything with algebraic laws, examples for
   specific behaviour, and a sync test against a temp folder for anything touching files.
4. When done, set the brief's `status` to `built`, list the commands to run (`pnpm format`,
   `pnpm test`, `pnpm typecheck`) and stop.

## Invariants (don't break these)

- **One writer per file.** A file under `devices/<deviceId>/` is only ever written or deleted by that device.
- **`board.json` is written once**, by the device that creates the board, and never changed.
- **The shared folder holds only op segments, snapshots and the write-once `board.json`.** Never put a
  database or any other mutable shared file there.
- **The fold is a join.** `apply` and `merge` must stay commutative, associative and idempotent. Every
  board field is a last-write-wins register ordered by HLC (wall, counter, device). The property tests in
  `test/board.prop.test.ts` guard this; new op kinds and fields must be added to the arbitraries in
  `test/arbitraries.ts` so they're covered.
- **Everything read from the folder is untrusted.** Decode with the decoders in `src/domain/json.ts` and
  return an `Either`; a bad line or file is reported, never thrown.
- **Archive, don't delete.** Cards and lists are archived; there are no tombstones yet.

## Layout

- `src/domain` – pure: ids, hybrid logical clock, fractional position keys, ops, the board fold and
  merge, JSON codecs. No I/O.
- `src/sync` – the folder port, file layout and formats, and the replica (`record`, `snapshot`, `sync`).
- `src/local` – app-level files in the local data folder: the install's profile and saved replicas.
- `src/app` – the tea-set program (`program.ts`), its effects over an injected `AppEnv`, and React
  views. Type-checked by `tsconfig.app.json` (Bundler resolution, DOM, `@/*` alias).
- `src/tauri` – the Tauri `FolderPort` adapter and the real `AppEnv`. `src-tauri/` is the Rust shell.
- `test` – unit, property and two-device sync tests.

## Conventions

- Prettier formats everything (`.prettierrc`): no semicolons, single quotes, 2 spaces, ES5 trailing
  commas. Write code in that style; don't hand-format against it.
- TypeScript, ESM, strict with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`. Imports use
  `.js` extensions.
- `@b-jones-rfd/func-help` for effects and errors: `Either` for decoding and validation, `State` for
  stamping ops with the clock, `AsyncIO` for file work, `Reader` to inject the folder, clock and limits
  (`SyncEnv`). The domain doesn't throw.
- func-help 0.7.0 is not stack-safe for long `bind` chains: keep folds over many ops as plain loops or
  `reduce`, not chains of `State`/`AsyncIO` binds.
- Branded ids from `src/domain/ids.ts`. A member is their lowercased work email; a device is one install.
- JSDoc on every export, written for someone new to the code. Mark deferred work with `@TODO:`.
- The planned UI uses `@b-jones-rfd/tea-set` for the program loop with React as the renderer; keep the
  domain free of both.
