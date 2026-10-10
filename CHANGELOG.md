# Changelog

All notable changes to TrackCLI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
