# Song versions in a Navidrome plugin (Phase 2, waiting on Navidrome)

Song versions (a Kasane Teto cover, a sped-up edit, an instrumental...) live on Hermes Music today. The plan is
to move the list of versions, and everyone's plays and hearts, into a Navidrome plugin called **Sour Versions**.
Hermes Music would stay the worker: it downloads versions, moves files, times them and serves their audio.

This note is the hand-off for that second step. Nothing below is built yet.

## Why it waits

- Released Navidrome (0.65.0, the version Umbrel runs) has no way for a plugin to answer requests from apps. A
  plugin can only call out over HTTP, store data, and run scheduled jobs.
- Draft PR navidrome/navidrome#5045 ("add HTTP endpoint capability") adds `nd_http_handle_request`, with routes at
  `/ext/<plugin>/*` and `/rest/ext/<plugin>/*`. Auth is set once per plugin (`subsonic`, `native` or `none`).
  It also adds a 1 MB request cap and a limit of 60 requests a minute per IP.
- Start Phase 2 only once a Navidrome **release** ships that capability and Umbrel's Navidrome app moves to that
  release. Re-check the PR's final names first: the route prefix, the `endpoints` permission and the limits.

## What 0.17 already did (Phase 1)

Hermes Music 3.18 (server.js):

- `ndUserFromCredential(src)` is the shared lookup from a Sour Player login (the Subsonic `u`/`t`/`s`) to a
  Navidrome account. Answers are kept 10 minutes.
- Plays and hearts are kept per Navidrome account, under `nd:<username>`:
  - Data kept under a profile moves to its account once the profile is linked to one.
  - Profiles that were never linked keep their own data, under the profile id.
  - Requests from 0.16 apps (profile and key) still land in the same place.
- Each version record has two halves:
  - The catalog half (`versionCatalog`) is what the plugin will hold: `id, label, kind, seconds, offset, lineUp,
    timing, gain, video, by, profile, requesterUser, at, link, requested, moved`.
  - The file half stays on Hermes: `file, from, tags, source, z, kindSet`.
- `GET /api/versions/export` (admins) returns the import bundle:
  `{schema: 1, songs: {songKey: {artist, title, keys, versions: [catalog]}}, plays: {username: {songKey:
  {versionId|"original": n}}}, favs: {username: {songKey: {versionId: {at, song}}}}, unlinked: {profileId:
  {name, plays, favs}}}`.
- `kind` is one of `instrumental | live | acoustic | remix | cover | other`, or null. Hermes works it out from
  names and titles, and the rename call can change it.

Sour Player 0.17 (`src/renderer/features/sour/versions/versions.ts`):

- `VersionsBackend` is the interface every caller goes through. It has two implementations:
  - `hermesBackend`: what the app uses today.
  - `pluginBackend`: written and ready, but not used yet.
- The app picks `pluginBackend` only when `GET <music server>/rest/ext/sour-versions/ping` answers with
  `sourVersions` in its JSON. It pings once per session, and only for Navidrome servers.
- A saved list remembers where it came from (`source`: `hermes:<address>` or `nd:<server id>`). A saved list from
  one place is never used for another.
- Audio (`fileUrl`), "Request a version" (`request`) and "put a song under another" (`link`) always go to
  Hermes Music.

## The plugin

**Where it goes.** The plugin goes in the sour-apps monorepo as `plugins/sour-versions/`, not under `apps/`.
Sour Player is only the first Sour app. The plugin serves any Sour app that knows the HTTP contract below, so it
must not assume Sour Player.

**Language and packaging.** Rust, built for `wasm32-wasip1` with the `nd-pdk` crate. `nd-pdk` is not on crates.io:
add it as a git dependency pinned to the Navidrome release tag. Ship `manifest.json` and `plugin.wasm` zipped
together as `sour-versions.ndp`.

**manifest.json**

- `permissions.endpoints`: `{auth: "subsonic", paths: [...]}` for every path in the contract below.
- `permissions.users`.
- `permissions.kvstore`: set `maxSize` to 64MB. The default of 1 MB would quietly stop saves.
- The config schema has `workerUser` (default `hermes`) and `extraAdmins[]`.

**Data (KV).** Keys are hashed because Japanese song keys can be longer than the 256-byte key limit.
`h(x)` = the first 16 hex characters of sha1(x).

- `song:<h(songKey)>` holds `{songKey, artist, title, keys, versions: [catalog]}`.
- `alias:<h(key)>` points to the main hash. Every key in `keys` gets an alias.
- `ver:<id>` holds the song hash.
- `plays:<username>:<h>` holds `{original|id: n}`.
- `fav:<username>:<h>` holds `{id: {at, song}}`.
- `jobs:<time>:<id>` holds `{op: video|remove|unlink, id, by, link?}`.
- `meta:schema` and `meta:imported`.

**The contract.** Calls go to `/rest/ext/sour-versions/<what>` with the usual Subsonic login. Answers are plain
JSON in Hermes Music's own shapes, so the app reads them the same way. The plugin never works out song keys
itself: the app sends `entry.key`, and Hermes sends `keys`. That avoids rebuilding version-keys.ts in Rust.

| Call | Answer |
| --- | --- |
| `GET ping` | `{ok: true, sourVersions: 1}` (the app looks for `sourVersions`) |
| `GET list` | `{songs, mine, favs, asked}`, as in Hermes `GET /api/versions` |
| `POST played {song, version}` | `{plays}` |
| `POST favorite {song, version, on, songId}` | `{favs}` |
| `POST rename {id, label?, kind?}` | the version (catalog, without `requesterUser`) |
| `POST video {id, link}` | the version; adds a `video` job for Hermes to time it |
| `POST remove {id}` | `{ok}`; adds a `remove` job (Hermes archives the file) |
| `POST unlink {id}` | `{ok}`; adds an `unlink` job (Hermes moves the file back into the library) |

**Rights.** They come from the endpoint's `user`:

- Admins are anyone with `isAdmin`, plus anyone in `extraAdmins`.
- Whoever asked for a version (`requesterUser`) may rename it or remove it.

**Worker calls (Hermes).** These are accepted only from `workerUser`:

- `POST worker/import`: a piece of the export bundle, each piece under 900 KB. Imports are idempotent by
  version id. Plays merge by taking the larger count, never by adding.
- `POST worker/upsert`: a new or re-measured version.
- `POST worker/drop`: a version that was removed.
- `GET worker/jobs?since=`: the jobs the plugin has queued.
- `POST worker/done`: marks jobs as finished.

## Hermes Music as the worker

- Hermes needs a Navidrome user, `hermes`, created by the owner without the admin role. Hermes stores its
  token and salt, never a password. The owner has to agree to that.
- Hermes posts `worker/upsert` or `worker/drop` after `processVersion`, `foldFile`, the timing checks,
  `unfoldVersion` and removes.
- Every 30 seconds, Hermes polls `worker/jobs` and carries each job out.
- The file half moves into `/data/version-files.json` (id → file, from, tags, source, z).
- Hermes keeps `GET /api/versions` answering for 0.16 and early 0.17 apps, from a copy it refreshes through the
  worker user.
- A Hermes admin button, "Move versions to Navidrome", sends the export bundle to `worker/import` in pieces.
  After the import, Hermes sets `config.versionsIn = "navidrome"`.

## Install on Umbrel (once)

1. Copy `sour-versions.ndp` to `/home/umbrel/umbrel/app-data/navidrome/data/plugins/`.
2. In `/home/umbrel/umbrel/app-data/navidrome/data/navidrome.toml`, add a `[Plugins]` section with
   `AutoReload = true`. Also raise the endpoint request limit, under whatever name the release gives it. Friends
   who share one IP through a tunnel would otherwise hit the 60-a-minute limit.
3. Restart Navidrome.
4. In Navidrome's Plugins page:
   - Turn on Sour Versions.
   - Set its users to everyone.
   - Set `workerUser` to `hermes`.

## Things to keep in mind

- Version audio never goes through the plugin, because of the 1 MB cap and the request limits. Versions still
  play only where Hermes Music can be reached.
- KV has no atomic increment, so two plays at the same moment can lose one count. That is rare, because each key
  is per person and per song.
- If a Navidrome user is renamed, their plays and hearts are left behind under the old name. If that matters,
  key them by `user.id` as well as the username.
- Keep the plugin call shapes identical to Hermes Music's. The app's parsing, the Favorites grid
  (`favs: {key: [{id, at, song}]}`) and other Sour apps all depend on them.
- Message for a missing or old plugin: `pluginBackend.oldMessage` already says to update the plugin in
  Navidrome's Plugins page. A Navidrome without the plugin simply keeps using Hermes Music.
