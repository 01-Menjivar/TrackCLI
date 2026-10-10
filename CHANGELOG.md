# Changelog

All notable changes to TrackCLI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.3] - 2026-10-09

### Performance
- **Format selection**: Prioritize direct stream copying for M4A audio (`ba[ext=m4a]/ba[acodec^=mp4a]/bestaudio/best`) to minimize unnecessary transcoding overhead while retaining quality.
- **Streaming album downloads**: Stream resolved album tracks directly to the download worker pool as they are discovered instead of blocking on full batch resolution.
- **Smart CLI routing**: Fast-path `--help`, `--version`, and `doctor` commands before performing asynchronous or synchronous configuration reads.
- **Single-pass HTML metadata extraction**: Consolidate `<meta>` tag extraction into a single regex pass with entity decoding.
- **Bounded memory caching**: Apply a bounded FIFO cache (`MAX_CACHE_ENTRIES = 250`) to streaming metadata and song searches to prevent memory growth during large batch operations.
- **Optimized yt-dlp search flags**: Add `--no-config` to search queries to skip unnecessary configuration file evaluations.

### Fixed
- **HTTP 416 range error prevention**: Restore `--no-continue` in yt-dlp arguments to prevent HTTP 416 range errors caused by stale `.part` files.
- **Candidate scoring regex escape**: Correct regex character class escaping in `scoreAudioCandidate` to properly escape metacharacters in queries and multi-word phrases.
- **Meta tag precedence**: Preserve "first-match-wins" semantics in `extractMetaTags` and ensure tags defining both `name` and `property` map correctly without overwriting earlier tags.
- **Concurrent download progress**: Restore early exit on progress lines in concurrent download mode to prevent fallthrough to regex parsing, and ensure case-insensitive matching for already downloaded files.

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
