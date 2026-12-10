# Changelog

All notable changes to TrackCLI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.0] - 2026-12-10

### Added
- **Live concurrent & batch progress**: Show an animated footer status indicator during parallel queues and batch pipelines while printing completed/failed tracks cleanly above it.
- **Animated post-processing status**: Display an animated spinner during FFmpeg audio conversion, metadata tagging, and cover art embedding on single-track downloads.
- **Interactive menu enhancements**: Show an active configuration summary bar under the header, add a `Check for updates` option, require `[y/N]` confirmation before resetting config, refresh the configuration card in place, and hint drag-and-drop for batch `.txt` paths.
- **Scoped npm distribution**: Publish as `@oscar_ayala/trackcli` (keeping `trackcli` and `track` binaries) and update `trackcli update`, `install.sh`, and `install.ps1` to install and check updates directly from npm.

### Changed
- **Direct 5-result interactive picker**: Show the top 5 YouTube candidates immediately (with `#1` preselected, `1-N` jump keys, and a `↺ Search again…` option) instead of requiring a separate `[Y/n]` confirmation step first.
- **Consistent TTY search routing**: Always prompt interactively when searching by text in a TTY even when flags like `--format`, `-o`, or `-m` are provided; URLs and batch files continue to download directly.
- **Honest download summaries**: Separate `downloaded`, `skipped (already existed)`, and `failed` counts in completion summaries, capture final extracted audio filenames from `[ExtractAudio] Destination`, and display the shared album/playlist subfolder in `Output`.
- **Terminal UI polish**: Add card title dividers (`├───┤`), CJK/emoji display-width calculation, auto-aligned key-value rows (`kvLines`), theme-adaptive native ANSI dim, sleeker `━`/`─` progress bars with file size, unified `✖` error icons, and no duplicate headers inside interactive mode.
- **Clearer HTTP 403 guidance**: Suggest updating `yt-dlp` and clearing its cache (`yt-dlp --rm-cache-dir`) when YouTube returns HTTP 403.

## [0.3.0] - 2026-11-28

### Added
- **Spotify public playlist support**: Paste any public `open.spotify.com/playlist/<id>` link directly or in batch `.txt` files to resolve all tracks (with exact duration cross-checking and artist normalization) and organize downloads into `<Playlist>/<01 - Artist - Track>.<ext>` without polluting album ID3 track numbers.

## [0.2.5] - 2026-11-28

### Fixed
- **YouTube format availability**: Remove hardcoded `--extractor-args youtube:player_client=web,mweb` so `yt-dlp` uses its up-to-date default clients instead of failing with `Requested format is not available`.
- **Spotify album & track duration extraction**: Fallback to Spotify's public `/embed/` `__NEXT_DATA__` payload when standard pages omit JSON-LD tracklists or durations, restoring full album downloads and exact duration cross-checking.

### Documentation
- **CLI help completeness**: Document `--playlist`, `--no-playlist`, `--cover`, `--no-overwrite`, and `trackcli config path` in `trackcli help`.
- **README accuracy**: Align terminal output examples, HTTP 429 rate-limit description, and cover art container notes across `README.md` and `README.es.md`.

## [0.2.4] - 2026-11-28

### Fixed
- **Linux installer package splitting**: Split multi-package strings (`nodejs npm`) into separate arguments in `install.sh` so `apt-get`, `dnf`, and `pacman` install Node.js reliably on clean systems.
- **Windows installer repository check**: Verify `package.json` belongs to `"trackcli"` before running `npm link` in `install.ps1`.
- **Batch playlist preservation**: Forward parsed CLI/config options to `readQueue` in `executeBatch` so `--playlist` and `config set playlist true` preserve `&list=` parameters.
- **Home directory (`~`) expansion**: Expand leading `~` and `~/` in output paths across CLI flags, global configuration, and download targets.
- **Direct album download resolution**: Use duration and artist metadata when scoring album tracks in `executeDownload` and keep track metadata aligned 1:1.
- **Spinner cleanup**: Wrap streaming metadata and batch resolution spinners in `try/finally` blocks to prevent runaway intervals on errors in interactive mode.
- **Config alias confirmation**: Print the canonical key and updated value (e.g. `cover`, `overwrite`) when using aliases like `minimal`, `thumbnail`, or `force` in `trackcli config set`.
- **Single-album batch progress**: Detect concurrent downloads dynamically in `runBatchPipeline` so single-entry album batches do not overlap terminal progress bars.
- **Apple Music JSON-LD fallback label**: Preserve `"Apple Music"` as the `service` label instead of hardcoding `"Spotify"` when parsing album JSON-LD.

## [0.2.3] - 2026-10-09

### Performance & Added
- **Format selection**: Prioritize direct stream copying for M4A audio (`ba[ext=m4a]/ba[acodec^=mp4a]/bestaudio/best`) to minimize unnecessary transcoding overhead while retaining quality.
- **Streaming album downloads**: Stream resolved album tracks directly to the download worker pool as they are discovered instead of blocking on full batch resolution.
- **Smart CLI routing**: Fast-path `--help`, `--version`, and `doctor` commands before performing asynchronous or synchronous configuration reads.
- **Single-pass HTML metadata extraction**: Consolidate `<meta>` tag extraction into a single regex pass with entity decoding.
- **Bounded memory caching**: Apply a bounded FIFO cache (`MAX_CACHE_ENTRIES = 250`) to streaming metadata and song searches to prevent memory growth during large batch operations.
- **Optimized yt-dlp search flags**: Add `--no-config` to search queries to skip unnecessary configuration file evaluations.

### Security & Robustness
- **Direct process execution**: Run standalone binaries (`yt-dlp.exe` and `ffmpeg.exe`) directly on Windows without `cmd.exe` shell wrapping, eliminating shell injection risks from remote metadata or user search terms.
- **Harden shell argument escaping**: Neutralize percent expansions (`%%`) and quote breakout attempts in `escapeShellArgForWindows`.
- **Release-pinned updates and installers**: Update `trackcli update`, `install.sh`, and `install.ps1` to pin release tags instead of the moving `main` branch, and verify SHA-256 checksums when downloading standalone binaries in `install.sh`.
- **Bounded remote buffers**: Cap remote HTML metadata responses at 2 MiB and candidate search output at 512 KiB to protect against memory exhaustion.

### Changed
- **CLI routing helper**: Refactor batch list file detection into a dedicated `isBatchListFile` helper for clarity and readability.

## [0.2.2] - 2026-10-09

### Fixed
- Pass explicit artist metadata to candidate scorer to improve official channel recognition without dashes.
- Enforce whole-word boundaries in candidate scoring to prevent false matches.
- Deduplicate URLs in queues to prevent race conditions during concurrent downloads.
- Prevent caching of failed streaming metadata lookups so transient network errors can be retried.
- Validate boolean values strictly in `config set`.
- Use English fallback title and update User-Agent string.
- Clean up git install URL to point to the release tag.
