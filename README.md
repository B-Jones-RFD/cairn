# cairn

Local-first task boards for Mac and Windows (Tauri), with no server. Each board lives in a shared folder
(a shared OneDrive folder for now). Every device appends its own operations to its own log segments in
that folder and reads everyone else's; the board is a deterministic fold over all operations.

This folder is the first spike: the merge model and file sync, with no UI or Tauri yet.

## Layout

- `src/domain` – ids, hybrid logical clock, fractional positions, operations and the board fold (pure)
- `src/sync` – folder port, segment files, snapshots and the sync pass
- `test` – property tests (fast-check) and a two-device simulation

## Rules the design depends on

- A file in the shared folder has exactly one writer: the device that created it.
- The local database never lives in the shared folder.
- Ops are ordered by (HLC, device id); fields merge last-write-wins; deletes are tombstones.

## Commands

```sh
pnpm install
pnpm format
pnpm test
pnpm typecheck
```
