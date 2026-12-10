# TrackCLI

Download audio from YouTube, or resolve public Spotify and Apple Music links into tagged local files. Wraps `yt-dlp` and `ffmpeg`.

**English** | [Español](README.es.md)

```text
◆ TrackCLI v0.4.0 · audio extractor

╭──────────────────────────────────────────────────────────╮
│ ✦ Spotify album detected (13 tracks)                     │
├──────────────────────────────────────────────────────────┤
│   Album   Random Access Memories                         │
│   Artist  Daft Punk                                      │
│   Year    2013                                           │
│   Tracks  13 songs                                       │
╰──────────────────────────────────────────────────────────╯

› Destination: /Music

✔ [1/13] 01 - Give Life Back to Music.mp3
✔ [2/13] 02 - The Game of Love.mp3

╭──────────────────────────────────────────────────────────╮
│ ✔ Download completed                                     │
├──────────────────────────────────────────────────────────┤
│   Tracks  13 downloaded (18.4s)                          │
│   Output  /Music/Daft Punk - Random Access Memories      │
╰──────────────────────────────────────────────────────────╯
```

## Install

Requires **Node.js 20+**, **`yt-dlp`**, and **`ffmpeg`** in your `PATH`. Run `trackcli doctor` anytime to check them.

```bash
npm install -g @oscar_ayala/trackcli
```

Or try it without installing:

```bash
npx @oscar_ayala/trackcli "Daft Punk - One More Time"
```

This installs the `trackcli` command (and `track` as a short alias).

If you don't have `Node.js`, `yt-dlp`, or `ffmpeg` installed yet, use the setup script:

**macOS / Linux**
```bash
curl -fsSL https://raw.githubusercontent.com/01-Menjivar/TrackCLI/main/install.sh | bash
```

**Windows (PowerShell)**
```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
irm https://raw.githubusercontent.com/01-Menjivar/TrackCLI/main/install.ps1 | iex
```
*(Setting `RemoteSigned` for `CurrentUser` lets PowerShell run `npm` and `trackcli` without admin rights.)*

## Usage

Pass a song name, a URL, a `.txt` file, or nothing at all. TrackCLI figures out what to do:

```bash
# Interactive menu (arrow keys, 1-7 to jump, Enter to select, Esc to cancel)
trackcli

# Search by name (opens a 5-result picker in a terminal)
trackcli "Daft Punk - One More Time"
trackcli "Daft Punk - One More Time" --format opus

# Download a YouTube video, Spotify track/album/playlist, or Apple Music track/album
trackcli "https://open.spotify.com/album/<ALBUM_ID>" -o ~/Music
trackcli "https://www.youtube.com/watch?v=<VIDEO_ID>"

# Download from a list file (URLs or "Artist - Song", one per line; # for comments)
trackcli list.txt -c 4
```

Explicit subcommands (`search`, `download`, `batch`) are also available if you prefer them in scripts. When piping or running in a non-interactive shell, `search` picks the highest-scoring match automatically instead of prompting.

Albums are saved into `Artist - Album/01 - Track.ext`, playlists into `Playlist/01 - Artist - Track.ext`, and single Spotify/Apple Music tracks as `Artist - Track.ext`.

### Defaults & config

Save your preferred settings once so you don't have to repeat flags (or edit them from `trackcli` → *Settings & Configuration*):

```bash
trackcli config                     # show active settings
trackcli config set format m4a      # mp3 | m4a | opus
trackcli config set output ~/Music
trackcli config set concurrency 4   # 1 to 6
trackcli config set cover false     # true | false
trackcli config set overwrite true  # true | false
trackcli config set playlist true   # true | false
trackcli config path                # print config.json location
trackcli config reset
```

### Options

| Flag | Alias | Description | Default |
| :--- | :--- | :--- | :--- |
| `--format <fmt>` | | Output format: `mp3`, `m4a`, or `opus` | `mp3` |
| `--output <dir>` | `-o` | Destination folder | `./trackcli-downloads` |
| `--concurrency <n>` | `-c` | Parallel downloads (`1`–`6`) | `3` |
| `--no-cover` / `--cover` | `-m` | Skip or embed YouTube thumbnail (MP3/M4A only) | enabled |
| `--overwrite` / `--no-overwrite` | `-f` | Overwrite existing files instead of skipping | `false` |
| `--playlist` / `--no-playlist` | | Download full playlist on URLs with `&list=` | `false` |

### Maintenance

```bash
trackcli doctor   # verify node, yt-dlp, and ffmpeg
trackcli update   # update to the latest version from npm
```

## Audio formats

Output quality is bounded by what YouTube (or the source URL) streams. TrackCLI does not upsample audio.

| Format | Processing | Cover art | Good fit for |
| :--- | :--- | :--- | :--- |
| `opus` | Remuxes native YouTube Opus (~128–160 kbps VBR) without re-encoding | No | Android, Linux, Windows, VLC, foobar2000, Plexamp (smallest files, no transcode) |
| `m4a` | Prefers native YouTube AAC (~128 kbps) without re-encoding | Yes | iPhone, iPad, Mac, CarPlay |
| `mp3` | Re-encodes `bestaudio` with LAME VBR 0 (~245 kbps) | Yes | Car USB stereos, older players, DJ gear (Rekordbox, Serato, CDJs) |

## How matching works

For Spotify and Apple Music links, TrackCLI only reads public page metadata (title, artist, album, track number, year, and duration). It never downloads audio from Spotify or Apple Music servers.

It then queries YouTube (`ytsearch5:`) and scores the top 5 candidates, favoring official *YouTube Music `- Topic`* uploads and matching durations while penalizing music videos, live sets, covers, remixes, and slowed/reverb edits unless you asked for them. Finally, `yt-dlp` and `ffmpeg` extract the audio, write metadata tags (ID3 / MP4 / Vorbis), and embed the thumbnail when supported.

Good to know:
- Matching is best-effort. For obscure tracks, run `trackcli "Artist - Song"` to pick from the top 5 candidates yourself.
- Public Spotify playlists are read from Spotify's embed page, which exposes up to 100 tracks. Private playlists aren't accessible.
- Apple Music supports public tracks and albums, not playlists.
- Cover art comes from YouTube's video thumbnail, so non-Topic uploads may have 16:9 art.

## Notice & license

TrackCLI is a local wrapper around `yt-dlp` and `ffmpeg`. It does not host audio or bypass DRM. You are responsible for how you use it and for complying with applicable copyright laws and terms of service. Spotify, Apple Music, and YouTube are trademarks of their respective owners.

MIT License — see [LICENSE](LICENSE).
