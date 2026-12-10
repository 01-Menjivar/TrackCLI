# TrackCLI

Descarga audio de YouTube o convierte enlaces públicos de Spotify y Apple Music en archivos locales con metadatos. Envuelve `yt-dlp` y `ffmpeg`.

[English](README.md) | **Español**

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

## Instalación

Necesitas **Node.js 20+**, **`yt-dlp`** y **`ffmpeg`** en tu `PATH`. Puedes verificarlos en cualquier momento con `trackcli doctor`.

```bash
npm install -g @oscar_ayala/trackcli
```

O pruébalo sin instalar:

```bash
npx @oscar_ayala/trackcli "Daft Punk - One More Time"
```

Esto instala el comando `trackcli` (y `track` como alias corto).

Si todavía no tienes `Node.js`, `yt-dlp` o `ffmpeg` instalados, usa el script automático:

**macOS / Linux**
```bash
curl -fsSL https://raw.githubusercontent.com/01-Menjivar/TrackCLI/main/install.sh | bash
```

**Windows (PowerShell)**
```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
irm https://raw.githubusercontent.com/01-Menjivar/TrackCLI/main/install.ps1 | iex
```
*(Configurar `RemoteSigned` en `CurrentUser` permite ejecutar `npm` y `trackcli` sin permisos de administrador.)*

## Uso

Pasa el nombre de una canción, un enlace, un archivo `.txt` o nada. TrackCLI detecta qué hacer según lo que escribas:

```bash
# Menú interactivo (flechas, 1-7 para saltar, Enter para elegir, Esc para cancelar)
trackcli

# Buscar por nombre (abre un selector con los 5 mejores resultados en terminal)
trackcli "Daft Punk - One More Time"
trackcli "Daft Punk - One More Time" --format opus

# Descargar un video de YouTube, pista/álbum/playlist de Spotify o pista/álbum de Apple Music
trackcli "https://open.spotify.com/album/<ID_ALBUM>" -o ~/Music
trackcli "https://www.youtube.com/watch?v=<ID_VIDEO>"

# Descargar desde un archivo de lista (URLs o "Artista - Canción", una por línea; # comenta)
trackcli lista.txt -c 4
```

Los subcomandos explícitos (`search`, `download`, `batch`) siguen disponibles si los prefieres en scripts. En entornos no interactivos (pipes o CI), `search` descarga automáticamente el mejor resultado sin pedir confirmación.

Los álbumes se guardan en `Artista - Álbum/01 - Canción.ext`, las playlists en `Playlist/01 - Artista - Canción.ext` y las pistas individuales de Spotify/Apple Music como `Artista - Canción.ext`.

### Configuración persistente

Guarda tus preferencias una sola vez para no repetir flags (o edítalas desde `trackcli` → *Settings & Configuration*):

```bash
trackcli config                     # ver configuración activa
trackcli config set format m4a      # mp3 | m4a | opus
trackcli config set output ~/Music
trackcli config set concurrency 4   # 1 a 6
trackcli config set cover false     # true | false
trackcli config set overwrite true  # true | false
trackcli config set playlist true   # true | false
trackcli config path                # ver ruta de config.json
trackcli config reset
```

### Opciones

| Opción | Alias | Descripción | Por defecto |
| :--- | :--- | :--- | :--- |
| `--format <fmt>` | | Formato de salida: `mp3`, `m4a` u `opus` | `mp3` |
| `--output <dir>` | `-o` | Carpeta de destino | `./trackcli-downloads` |
| `--concurrency <n>` | `-c` | Descargas simultáneas (`1`–`6`) | `3` |
| `--no-cover` / `--cover` | `-m` | Omite o incrusta la miniatura de YouTube (solo MP3/M4A) | activa |
| `--overwrite` / `--no-overwrite` | `-f` | Sobrescribe archivos existentes en lugar de omitirlos | `false` |
| `--playlist` / `--no-playlist` | | Descarga la playlist completa en URLs con `&list=` | `false` |

### Mantenimiento

```bash
trackcli doctor   # verificar node, yt-dlp y ffmpeg
trackcli update   # actualizar a la última versión desde npm
```

## Formatos de audio

La calidad máxima depende del stream que entregue YouTube (o el sitio de origen). TrackCLI no inventa ni mejora calidad.

| Formato | Procesamiento | Portada | Recomendado para |
| :--- | :--- | :--- | :--- |
| `opus` | Remuxea el stream nativo de YouTube (~128–160 kbps VBR) sin recodificar | No | Android, Linux, Windows, VLC, foobar2000, Plexamp (menor peso, sin recodificación) |
| `m4a` | Prefiere el stream AAC nativo de YouTube (~128 kbps) sin recodificar | Sí | iPhone, iPad, Mac, CarPlay |
| `mp3` | Recodifica `bestaudio` con LAME VBR 0 (~245 kbps) | Sí | Autorradios USB, reproductores antiguos, equipo DJ (Rekordbox, Serato, CDJs) |

## Cómo elige el audio

En enlaces de Spotify y Apple Music, TrackCLI solo lee los metadatos públicos de la página (título, artista, álbum, número de pista, año y duración). Nunca descarga audio de los servidores de Spotify ni de Apple Music.

Con esos datos busca en YouTube (`ytsearch5:`) y puntúa los 5 primeros resultados: favorece canales oficiales *YouTube Music `- Topic`* y duraciones coincidentes, y penaliza videoclips, grabaciones en vivo, covers, remixes y ediciones *slowed/reverb* salvo que las pidas en la búsqueda. Luego `yt-dlp` y `ffmpeg` extraen el audio, escriben las etiquetas (ID3 / MP4 / Vorbis) e incrustan la miniatura cuando el formato lo soporta.

A tener en cuenta:
- La coincidencia es *best-effort*. Para temas poco conocidos, usa `trackcli "Artista - Canción"` para elegir tú entre los 5 resultados.
- Las playlists públicas de Spotify se leen desde su embed público, que expone hasta 100 pistas. Las playlists privadas no son accesibles.
- Apple Music soporta pistas y álbumes públicos, no playlists.
- La portada sale de la miniatura de YouTube, así que en subidas fuera de `- Topic` puede ser 16:9.

## Aviso y licencia

TrackCLI es un wrapper local sobre `yt-dlp` y `ffmpeg`. No aloja audio ni elude DRM. Eres responsable del uso que le des y de cumplir con las leyes de derechos de autor y términos de servicio aplicables. Spotify, Apple Music y YouTube son marcas de sus respectivos dueños.

Licencia MIT — ver [LICENSE](LICENSE).
