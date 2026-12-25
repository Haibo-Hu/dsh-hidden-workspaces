# dsh-hidden-workspaces

Hide workspaces from navigation in DeepSeek Harness without archiving, moving, renaming, or deleting anything. This is a display-layer plugin for DSH `0.3.0-rc.2` (Desktop profile first, with Web compatibility in mind).

## Features

- **Hide workspace** from the workspace row's right-click menu or its `⋯` menu. The workspace row and its sessions disappear together from the sidebar views, sidebar search, pickers, and other navigation surfaces backed by the official Client snapshots.
- **Pure display projection.** The plugin never calls archive/delete/reorder APIs, never edits official workspace storage, and never writes session headers, logs, or project directories. It only stores hidden workspace IDs and timestamps in its own storage domain.
- **Main-session exception.** If the currently open main-view session belongs to a hidden workspace, the main view keeps working. The hidden session remains in `sessions.list.byId` while absent from `sessions.list.ids`, search, pickers, and navigation lists. Leaving the main view removes it from `byId` as well; it can only be reopened from notifications/approvals or after restoring its workspace in Settings.
- **Settings → Hidden workspaces.** Lists hidden workspaces with title, path, session count, hidden time, last activity, and running/pending counts. Supports search, select-all, restore selected, restore all, delete hidden records (with confirmation), clean up invalid records, and clear all hidden records.
- **Invalid records.** If a hidden workspace's registration was removed outside this plugin, its record is shown as invalid and can be cleaned up. Sessions that lost their workspace attribution may return to Ungrouped; the plugin does not store session IDs to keep hiding them.
- **Real-time sync.** The Host exposes a small HTTP API plus an SSE stream. Windows/browsers connected to the same Host process update each other in real time. Separate Host processes do not synchronize in real time (storage-domain limitation).
- **Theme and locale aware.** Styles use DSH theme tokens only; UI copy and dates follow the active DSH locale and are available in Chinese and English.

## Install

### Install from GitHub (recommended)

In DSH, open **Settings → Plugins → Add plugin** and enter:

```text
https://github.com/Haibo-Hu/dsh-hidden-workspaces
```

Or call `plugin_manager` `install_bundle` with that GitHub URL as the target.

### Install from a local directory

Add this workspace directory through **Settings → Plugins → Add plugin**, or call `plugin_manager` `install_bundle` with this absolute directory as the target.

For local development from a checkout:

```powershell
pnpm install --prod
```

`zod` is declared in `package.json` and is the only runtime dependency.

## Usage

1. Right-click a workspace row in the sidebar, or open its `⋯` menu, then choose **Hide workspace**.
2. The workspace and its sessions disappear from navigation. A toast offers **Undo**.
3. Open **Settings → Hidden workspaces** to search, restore, or clean up hidden records.

### Delete hidden records vs. restore

**Restore** removes the hidden record. **Delete hidden records** performs the same Host operation but uses a heavier confirmation and wording so it cannot be mistaken for deleting a workspace. It does not delete the DSH workspace registration, sessions, directories, or logs. **Clear hidden records** removes all records owned by this plugin, also without touching DSH data.

## Data and boundaries

- Hidden state lives in the `workspace_hide` v1 storage domain. On a standard DSH home it is:
  - `%USERPROFILE%\.dsh\storages\workspace_hide.json` on Windows
  - `$DSH_HOME/storages/workspace_hide.json` in general
- Each record is keyed by workspace ID and contains only `{ "hiddenAt": <epoch milliseconds> }`. No paths, titles, or session IDs are stored.
- **Hiding is not a security boundary.** It does not encrypt, password-protect, or hide data from the Host, APIs, session logs, or other tools. It only changes display projections in the Client.
- **Uninstall/disable semantics:** removing or disabling the plugin removes its code, so every workspace becomes visible again. The hidden record file is intentionally kept. Reinstalling/re-enabling restores the hidden list. Use **Clear hidden records** before uninstalling if that list should not remain.
- **Main-view exception:** see above. A hidden workspace's currently open session remains usable in the main view, but is hidden from sidebar/search/pickers/history.
- **External workspace deletion:** if a workspace registration is removed outside this plugin, its sessions can become Ungrouped. This plugin does not maintain a separate session-ID hiding list; it only surfaces and cleans the invalid record.
- **Compatibility caveat:** sidebar/search/picker filtering relies on official Client snapshot sources and on `sessions.list.set(<raw shallow clone>)` for subscriber wake-up. These are internal 0.3.0-rc.2 shapes, not public filtering hooks. On a DSH upgrade, rerun the acceptance tests; if a shape is unsupported, the plugin logs a `dsh-hidden-workspaces:` warning and leaves the affected UI visible (fail-open).
- **Third-party sidebar:** verified together with `dsh-better-sidebar` `0.35.1` for its workspace list and main-view flow. When the current main session belongs to a hidden workspace, better-sidebar's Tasks panel still renders that main session's own task tree (including active subagents) because it reads `projectionsBySession`; sidebar lists still hide non-main sessions. Complex third-party views that read the same internal snapshots should be rechecked after upgrades.

## Architecture

- `index.js`: Host loader shim; imports `lib/host.js` with a content hash so a reload picks up changed Host code.
- `lib/host.js`: `workspace_hide` domain, state/epoch/revision snapshots, exact HTTP routes, SSE stream, owner-only index injection, and cleanup on unload.
- `client.js`: browser half (`window.__ModuleLoader__`), hidden store, workspace/session projection wrappers, search filtering, workspace context menu, undo toast, and Settings page.
- `client.css`: theme-token styles for the Settings page and confirmation dialog.
- `test/`: Node built-in tests for Host routes/storage/SSE and the Client harness (projection, main exception, wake-up, dispose, fail-open).

## Development and tests

```powershell
node --check index.js
node --check lib/host.js
node --check client.js
node --test test/*.test.mjs
```

If the Windows sandbox prevents Node's test runner from spawning isolated child processes, run:

```powershell
node --test --test-isolation=none test/*.test.mjs
```

See [README.zh.md](README.zh.md) for the Chinese guide.
