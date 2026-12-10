# TrackCLI

<p align="center">
  <strong>A zero-dependency Node.js wrapper around <code>yt-dlp</code> and <code>ffmpeg</code> with heuristic YouTube audio matching and metadata tagging.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D20.0-brightgreen.svg" alt="Node.js 20+"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey.svg" alt="Platform: macOS, Linux, Windows">
  <a href="package.json"><img src="https://img.shields.io/badge/dependencies-0%20npm%20deps-orange.svg" alt="0 npm dependencies"></a>
  <a href="https://github.com/01-Menjivar/TrackCLI/pulls"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs Welcome"></a>
</p>

<p align="center">
  <strong>English</strong> | <a href="README.es.md">Español</a>
</p>

---

## Why TrackCLI?

Downloading music from YouTube with raw `yt-dlp` often gives you **music videos with dialogue intros, sound effects, or altered audio**, and leaves you manually renaming files and filling in artist/album tags.

**What TrackCLI actually does:**
1. You pass a song name, a YouTube/`yt-dlp`-supported URL, or a public **Spotify / Apple Music** link.
2. For Spotify and Apple Music links, it **only reads public metadata** (title, artist, album, track number, year, and duration) — it does **not** download audio from Spotify or Apple Music servers.
3. A **heuristic scorer** evaluates the top 5 YouTube search results (`ytsearch5:`), favoring label-distributed *YouTube Music `- Topic`* tracks and matching duration while penalizing music videos, live recordings, remixes, and slowed/reverb uploads.
4. It delegates extraction to `yt-dlp` + `ffmpeg`, writes metadata tags (ID3 / MP4 / Vorbis), and embeds the YouTube thumbnail as cover art (MP3/M4A).

```text
◆ TrackCLI v0.3.0 · audio extractor

╭──────────────────────────────────────────────────────────╮
│ ✦ Spotify album detected (13 tracks)                     │
│   Album    Random Access Memories                        │
│   Artist   Daft Punk                                     │
│   Year     2013                                          │
│   Tracks   13 songs                                      │
╰──────────────────────────────────────────────────────────╯

› Destination: /Music

✔ [1/13] 01 - Give Life Back to Music.mp3
✔ [2/13] 02 - The Game of Love.mp3

╭──────────────────────────────────────────────────────────╮
│ ✔ Download completed                                     │
│   Tracks   13 downloaded (18.4s)                         │
│   Output   /Music                                        │
╰──────────────────────────────────────────────────────────╯
```

---

## Highlights

- **Heuristic Audio Matching (Best-Effort):** Scores the top 5 YouTube results to favor *YouTube Music `- Topic`* art tracks and matching durations while penalizing music videos, remixes, live versions, and covers.
- **Metadata Tagging & Thumbnails:** Writes title, artist, album, track number, year, and genre tags (ID3 for MP3, MP4 atoms for M4A, Vorbis comments for Opus), and embeds the YouTube video thumbnail in MP3/M4A.
- **Dual Interaction Modes:** Run `trackcli` without arguments for a keyboard-navigable interactive menu (`↑` / `↓` / `Enter`), or use direct CLI flags and automated pipelines.
- **Smart CLI Routing:** Pass any URL, `.txt` list file, or song name without having to remember subcommands (`search`, `download`, `batch`).
- **Concurrent Pipeline:** Producer-consumer queue with controlled concurrency (`1–6`), staggered worker startup, and clear YouTube rate-limit diagnostics (HTTP 429 / 403).
- **Transparent Audio Formats:** Choose between native Opus remuxing (no cover thumbnail), native M4A/AAC (~128 kbps on YouTube), or re-encoded MP3 VBR 0 for universal compatibility.
- **Zero NPM Dependencies:** Written in native Node.js ESM (requires system `yt-dlp` and `ffmpeg`).

---

## Table of Contents

- [Why TrackCLI?](#why-trackcli)
- [Highlights](#highlights)
- [How It Works](#how-it-works)
  - [1. Interaction Modes](#1-interaction-modes)
  - [2. Heuristic Selection Engine (Under the Hood)](#2-heuristic-selection-engine-under-the-hood)
- [Audio Formats](#audio-formats)
  - [Device Recommendation Guide](#device-recommendation-guide)
- [Requirements](#requirements)
- [Installation](#installation)
  - [Automatic Installer (macOS / Linux)](#automatic-installer-macos--linux)
  - [Automatic Installer (Windows)](#automatic-installer-windows)
  - [Global Install via npm](#global-install-via-npm)
- [Usage Guide](#usage-guide)
  - [Smart CLI Routing](#smart-cli-routing)
  - [Interactive Menu](#interactive-menu)
  - [Search by Title / Artist](#search-by-title--artist)
  - [Download by URL (Tracks & Albums)](#download-by-url-tracks--albums)
  - [Batch Download (from .txt list)](#batch-download-from-txt-list)
  - [Persistent Configuration](#persistent-configuration)
- [CLI Options](#cli-options)
- [System Diagnostics](#system-diagnostics)
- [Legal Notice](#legal-notice)
- [License](#license)

---

## How It Works

TrackCLI operates both interactively and unattended through two main components: an assisted terminal user interface and an automated heuristic scoring engine.

### 1. Interaction Modes

- **Interactive Menu (`trackcli`):** Running without arguments opens a keyboard-navigable menu (`↑` / `↓` / `Enter`) allowing you to search, download URLs/albums, process batch lists, update persistent configuration, or run diagnostics without memorizing flags.
  - **Smart Confirmation:** When searching by name, the engine identifies and proposes the best official match.
  - **Interactive Selector:** If the top suggestion is not the intended version, an interactive terminal menu lets you inspect alternate candidates (with channel and duration) to pick the correct version or refine the search without exiting.
- **Direct Command Mode:** Enables automation and scripted pipelines via subcommands (`search`, `download`, `batch`), flags, and concurrent queue processing.

### 2. Heuristic Selection Engine (Under the Hood)

To prefer clean studio uploads over music videos when searching YouTube:

1. **Public Metadata Lookup:** Reads public metadata from Spotify pages/embeds or the iTunes Lookup API for Apple Music (artist, title, release year, track number, and duration).
2. **Scoring Algorithm (top 5 YouTube results):**
   - **Official Source Priority:** Rewards *YouTube Music `- Topic`* channels and official artist/VEVO channels.
   - **Duration Cross-Check:** Rewards candidates close to the reference duration (±2s highest bonus, ±5s smaller bonus) and penalizes large mismatches (≥15s / ≥30s).
   - **Content Penalties:** Penalizes music videos (*Official Video*, *MV*), live performances, covers, remixes, slowed/reverb edits, and clean/radio edits unless explicitly requested in the query.
3. **Download & Tagging:** Passes the matched URL to `yt-dlp` and `ffmpeg` to extract audio, write container metadata tags, and optionally embed the YouTube video thumbnail (MP3/M4A).

> **Known limitations:**
> - **Best-effort matching:** Because audio comes from YouTube search, obscure tracks or tracks missing from YouTube Music `- Topic` channels may match an alternate upload. Use interactive search (`trackcli "Artist - Song"`) to inspect and pick from the top 5 candidates.
> - **Spotify playlists:** Public Spotify playlists are read via Spotify's public embed page, which exposes **up to 100 tracks**. Private or personalized playlists are not accessible.
> - **Apple Music:** Supports public tracks and albums (playlists are not supported).
> - **Cover art:** Uses YouTube's video thumbnail (`--embed-thumbnail`), not Spotify/Apple Music artwork. Some non-Topic thumbnails are 16:9 rather than square.

---

## Audio Formats

TrackCLI does not upsample or invent audio quality — output is limited by what YouTube (or the source site) streams. The three formats have distinct technical behavior:

| Format | Option | Actual Processing | Cover Thumbnail | Best For |
| :--- | :--- | :--- | :--- | :--- |
| **Opus** | `--format opus` | Remuxes the native Opus stream without re-encoding when available (on YouTube, typically ~128–160 kbps VBR); transcodes if the source has no Opus stream. | **No** (metadata tags only) | Best fidelity-to-size ratio on Android, Linux, Windows, VLC, foobar2000, Plexamp. |
| **M4A / AAC** | `--format m4a` | Prefers native `m4a`/`mp4a` stream (on YouTube, ~128 kbps AAC) to avoid re-encoding; falls back to transcoding if unavailable. | **Yes** (YouTube thumbnail) | Native playback on Apple devices (iPhone, iPad, Mac, CarPlay) without re-encoding. |
| **MP3** *(default)* | `--format mp3` | Re-encodes from `bestaudio` using FFmpeg LAME VBR 0 (`-q:a 0`, ~245 kbps). Lossy-to-lossy transcode; larger files than source, chosen to minimize further quality loss. | **Yes** (YouTube thumbnail) | Car stereos, USB speakers, older players, and DJ gear that require MP3. |

### Device Recommendation Guide

- **Choose MP3 if:**
  - You need universal compatibility with **car stereos** (USB), older players, or **DJ software/hardware** (Rekordbox, Serato, Traktor, CDJs).
  - *Trade-off:* Re-encoded from the lossy source stream, so files are larger than Opus/M4A with no quality gain over the source.

- **Choose M4A (AAC) if:**
  - Your primary ecosystem is **Apple** (iPhone, iPad, Mac, Apple Watch, CarPlay) and you want embedded thumbnails without re-encoding on YouTube.
  - *Trade-off:* YouTube's native AAC stream is ~128 kbps.

- **Choose Opus if:**
  - You listen on **Android**, **Linux / Windows**, or modern players (VLC, foobar2000, Poweramp, Musicolet, Plexamp) and want the untouched YouTube audio stream with the smallest file size.
  - *Trade-off:* No embedded cover thumbnail, and the stock iOS Music app / legacy car stereos do not play `.opus` natively.

---

## Requirements

- **Node.js** (version 20.0 or higher)
- **yt-dlp**
- **FFmpeg**

Check tool availability on your system anytime with:
```bash
trackcli doctor
```

---

## Installation

### Automatic Installer (macOS / Linux)
```bash
curl -fsSL https://raw.githubusercontent.com/01-Menjivar/TrackCLI/v0.3.0/install.sh | bash
```

### Automatic Installer (Windows)

In PowerShell (run this first to allow script execution if not already enabled):
```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

Then run the installer:
```powershell
irm https://raw.githubusercontent.com/01-Menjivar/TrackCLI/v0.3.0/install.ps1 | iex
```

> **Note:** Windows blocks script execution by default in PowerShell. Setting `RemoteSigned` for the `CurrentUser` scope (does not require administrator privileges) is required so that both `npm` and the `trackcli` command can run without security policy errors.

### Global Install via npm
```bash
npm install --global https://github.com/01-Menjivar/TrackCLI/archive/refs/tags/v0.3.0.tar.gz
```

---

## Usage Guide

### Smart CLI Routing

TrackCLI automatically understands what you want to do based on the input argument:

```bash
# Search and download by song name
trackcli "Artist - Song"

# Download a track or full album from URL
trackcli "https://open.spotify.com/album/<ALBUM_ID>" -o ~/Music

# Process a batch file of songs/links
trackcli list.txt -c 4
```

*(Explicit subcommands `search`, `download`, and `batch` remain available for scripts and CI/CD).*

### Interactive Menu
Launch the keyboard-driven terminal menu to search, download tracks/albums, batch process, adjust persistent settings, or diagnose dependencies:
```bash
trackcli
```
*Navigate with `↑` / `↓`, confirm with `Enter`, cancel with `Esc` or `q`.*

### Search by Title / Artist
```bash
# Default MP3 download with cover art
trackcli search "Artist - Song"

# Direct Opus download (no re-encoding)
trackcli search "Artist - Song" --format opus

# Fast download without cover art
trackcli search "Artist - Song" -m
```

### Download by URL (Tracks & Albums)
```bash
# Single track from Spotify or Apple Music (saved as "Artist - Track.ext")
trackcli download "https://open.spotify.com/track/<TRACK_ID>"
trackcli download "https://music.apple.com/us/album/<ALBUM_NAME>/<ALBUM_ID>?i=<TRACK_ID>"

# YouTube link
trackcli download "https://www.youtube.com/watch?v=<VIDEO_ID>"

# Full album (organized in "Artist - Album/" folder with "01 - Track.ext")
trackcli download "https://open.spotify.com/album/<ALBUM_ID>"
trackcli download "https://music.apple.com/us/album/<ALBUM_NAME>/<ALBUM_ID>"

# Public playlists (Spotify public playlists: up to 100 tracks, saved in "Playlist/" with "01 - Artist - Track.ext")
trackcli download "https://open.spotify.com/playlist/<PLAYLIST_ID>"
trackcli download "https://www.youtube.com/playlist?list=<PLAYLIST_ID>"

# Multiple URLs downloaded in parallel to a specific folder
trackcli download "<URL_1>" "<URL_2>" "<URL_3>" -o ~/Music
```

### Batch Download (from .txt list)
Process a list of links or song queries (one per line):
```bash
trackcli batch list.txt -o ~/Music -c 4
```

*Example `list.txt`:*
```text
# URLs or song titles
https://open.spotify.com/track/<TRACK_ID>
https://open.spotify.com/album/<ALBUM_ID>
https://music.apple.com/us/album/<ALBUM_NAME>/<ALBUM_ID>
https://www.youtube.com/watch?v=<VIDEO_ID>
Artist One - Track One
Artist Two - Track Two
```

### Persistent Configuration
Define your global preferences in `config.json` so they apply automatically without passing CLI flags every time (also accessible via `trackcli` → `Settings`):

```bash
# View active configuration
trackcli config

# Set default audio format (mp3, m4a, or opus)
trackcli config set format opus

# Set default output directory
trackcli config set output ~/Music

# Set concurrency level for batch/album downloads (1 to 6, recommended: 3)
trackcli config set concurrency 4

# Enable or disable cover art embedding by default (true | false)
trackcli config set cover false

# Always overwrite existing files by default (true | false)
trackcli config set overwrite true

# Download full playlists by default when pasting URLs with &list= (true | false)
trackcli config set playlist true

# Display path to config.json
trackcli config path

# Reset settings to factory defaults
trackcli config reset
```

---

## CLI Options

| Option | Alias | Description | Values | Default |
| :--- | :--- | :--- | :--- | :--- |
| `--format` | | Audio output format. | `opus`, `m4a`, `mp3` | `mp3` |
| `--output` | `-o` | Output directory where files are saved. | `<directory>` | `./trackcli-downloads` |
| `--concurrency` | `-c` | Number of concurrent downloads in queues and albums. | `1` to `6` (recommended: `3`) | `3` |
| `--no-cover` / `--cover` | `-m` | Skip or embed YouTube thumbnail as cover art (MP3/M4A only; metadata tags are always written). | Boolean flag | Cover enabled |
| `--overwrite` / `--no-overwrite` | `-f` | Overwrite or skip files if they already exist at destination. | Boolean flag | `false` |
| `--playlist` / `--no-playlist` | | Force or disable downloading entire playlists on URLs with `&list=`. | Boolean flag | `false` |

---

## System Diagnostics

```bash
# Check dependencies and system status
trackcli doctor

# Update to the latest version directly from GitHub
trackcli update
```

---

## Legal Notice

- **Software Scope:** TrackCLI is a local automation utility that parses public streaming web metadata and interfaces with installed system utilities (`yt-dlp` and `ffmpeg`). It does not host, store, stream, or distribute copyrighted audio files.
- **No DRM Circumvention:** TrackCLI does not bypass or circumvent digital rights management (DRM); it does not extract audio streams from Spotify or Apple Music servers.
- **User Responsibility:** Users are solely responsible for how they use this tool, the content they access, and compliance with copyright laws and applicable terms of service in their jurisdiction.
- **Trademarks:** Spotify, Apple Music, and YouTube are trademarks of their respective owners. TrackCLI is an independent open-source project with no affiliation, sponsorship, or endorsement from these entities.

---

## License

Distributed under the [MIT](LICENSE) License.
