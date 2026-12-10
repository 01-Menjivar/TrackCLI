# TrackCLI

<p align="center">
  <strong>Wrapper en Node.js sin dependencias npm sobre <code>yt-dlp</code> y <code>ffmpeg</code>, con selección heurística en YouTube y etiquetado de metadatos.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="Licencia: MIT"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D20.0-brightgreen.svg" alt="Node.js 20+"></a>
  <img src="https://img.shields.io/badge/plataformas-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey.svg" alt="Plataformas: macOS, Linux, Windows">
  <a href="package.json"><img src="https://img.shields.io/badge/dependencias-0%20npm%20deps-orange.svg" alt="0 dependencias npm"></a>
  <a href="https://github.com/01-Menjivar/TrackCLI/pulls"><img src="https://img.shields.io/badge/PRs-bienvenidos-brightgreen.svg" alt="PRs Bienvenidos"></a>
</p>

<p align="center">
  <a href="README.md">English</a> | <strong>Español</strong>
</p>

---

## ¿Por qué TrackCLI?

Descargar música de YouTube con `yt-dlp` directamente suele devolverte **videoclips con diálogos, efectos de sonido o audio alterado**, y te deja renombrando archivos y rellenando etiquetas a mano.

**Lo que TrackCLI hace realmente:**
1. Le pasas un nombre de canción, un enlace de YouTube (u otro sitio soportado por `yt-dlp`), o un enlace público de **Spotify / Apple Music**.
2. En enlaces de Spotify y Apple Music, **solo lee metadatos públicos** (título, artista, álbum, número de pista, año y duración) — **no** descarga audio de los servidores de Spotify ni de Apple Music.
3. Un **motor heurístico** puntúa los 5 primeros resultados de YouTube (`ytsearch5:`), priorizando pistas de *YouTube Music `- Topic`* y duración coincidente mientras penaliza videoclips, grabaciones en vivo, remixes y versiones *slowed/reverb*.
4. Delega la extracción a `yt-dlp` + `ffmpeg`, escribe etiquetas de metadatos (ID3 / MP4 / Vorbis) e incrusta la miniatura de YouTube como portada (MP3/M4A).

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

## Características destacadas

- **Selección heurística en YouTube (best-effort):** Evalúa los 5 primeros resultados para priorizar pistas *YouTube Music `- Topic`* y coincidencias de duración, penalizando videoclips, remixes, covers y versiones en vivo.
- **Metadatos y miniatura:** Escribe título, artista, álbum, número de pista, año y género (ID3 en MP3, átomos MP4 en M4A y Vorbis Comments en Opus), e incrusta la miniatura de YouTube en MP3 y M4A.
- **Doble modo de interacción:** Ejecuta `trackcli` sin argumentos para abrir un menú interactivo navegable con flechas (`↑` / `↓` / `Enter`), o utiliza flags y subcomandos para automatización.
- **Despacho inteligente (Smart Routing):** Pega cualquier URL, archivo `.txt` o nombre de canción sin tener que recordar subcomandos (`search`, `download`, `batch`).
- **Pipeline concurrente:** Cola productor-consumidor con concurrencia controlada (`1–6`), arranque escalonado de workers y diagnóstico claro ante límites temporales de YouTube (HTTP 429 / 403).
- **Formatos transparentes:** Elige entre remux nativo a Opus (sin miniatura de portada), M4A/AAC nativo (~128 kbps en YouTube) o MP3 VBR 0 recodificado para máxima compatibilidad.
- **Cero dependencias npm:** Escrito en Node.js ESM nativo (requiere `yt-dlp` y `ffmpeg` instalados en el sistema).

---

## Índice

- [¿Por qué TrackCLI?](#por-qué-trackcli)
- [Características destacadas](#características-destacadas)
- [¿Cómo funciona?](#cómo-funciona)
  - [1. Modos de interacción](#1-modos-de-interacción)
  - [2. Motor de selección heurística (bajo el capó)](#2-motor-de-selección-heurística-bajo-el-capó)
- [Formatos de audio](#formatos-de-audio)
  - [Guía de selección según tu dispositivo](#guía-de-selección-según-tu-dispositivo)
- [Requisitos](#requisitos)
- [Instalación](#instalación)
  - [Instalador automático (macOS / Linux)](#instalador-automático-macos--linux)
  - [Instalador automático (Windows)](#instalador-automático-windows)
  - [Instalación global con npm](#instalación-global-con-npm)
- [Guía de Uso](#guía-de-uso)
  - [Despacho inteligente (Smart Routing)](#despacho-inteligente-smart-routing)
  - [Menú interactivo](#menú-interactivo)
  - [Búsqueda por nombre](#búsqueda-por-nombre)
  - [Descarga por enlace (Pistas y Álbumes)](#descarga-por-enlace-pistas-y-álbumes)
  - [Descarga por lotes (archivo .txt)](#descarga-por-lotes-archivo-txt)
  - [Configuración persistente](#configuración-persistente)
- [Opciones de línea de comandos](#opciones-de-línea-de-comandos)
- [Diagnóstico del sistema](#diagnóstico-del-sistema)
- [Consideraciones legales](#consideraciones-legales)
- [Licencia](#licencia)

---

## ¿Cómo funciona?

TrackCLI opera tanto de forma interactiva como desatendida mediante dos componentes: la interfaz de usuario asistida y el motor de selección heurística.

### 1. Modos de interacción

- **Menú interactivo (`trackcli`):** Al ejecutar el comando sin argumentos, se despliega un menú navegable con las flechas del teclado (`↑` / `↓` / `Enter`) que permite acceder a todas las funciones (búsqueda, descarga por enlace/álbum, listas por lotes, configuración persistente o diagnóstico) sin forzar una búsqueda inmediata.
  - **Confirmación inteligente:** Al buscar por nombre, el sistema analiza las fuentes y propone la mejor coincidencia oficial encontrada.
  - **Selector interactivo:** Si la coincidencia propuesta no es la deseada, se despliega un menú en terminal navegable con las flechas del teclado (`↑` / `↓` / `Enter`), mostrando las pistas alternativas junto con su canal y duración para seleccionar la versión correcta o reintentar la búsqueda sin abandonar la sesión.
- **Modo de comandos directos:** Permite la ejecución directa y la automatización mediante subcomandos explícitos (`search`, `download`, `batch`), flags de configuración y procesamiento concurrente.

### 2. Motor de selección heurística (bajo el capó)

Para priorizar subidas limpias de estudio frente a videoclips al buscar en YouTube:

1. **Lectura de metadatos públicos:** Lee metadatos públicos desde páginas/embeds de Spotify o la API pública de iTunes Lookup para Apple Music (artista, título, año, número de pista y duración).
2. **Algoritmo de puntuación (top 5 resultados de YouTube):**
   - **Prioridad a canales oficiales:** Bonifica canales *YouTube Music `- Topic`* y canales oficiales del artista / VEVO.
   - **Verificación de duración:** Bonifica candidatos cercanos a la duración de referencia (±2s bonificación máxima, ±5s menor) y penaliza diferencias grandes (≥15s / ≥30s).
   - **Penalizaciones de contenido:** Penaliza videoclips (*Official Video*, *MV*), grabaciones en vivo, covers, remixes, ediciones *slowed/reverb* y versiones *clean/radio edit* salvo que se pidan en la búsqueda.
3. **Descarga y etiquetado:** Pasa la URL elegida a `yt-dlp` y `ffmpeg` para extraer el audio, escribir metadatos del contenedor y opcionalmente incrustar la miniatura de YouTube (MP3/M4A).

> **Limitaciones conocidas:**
> - **Coincidencia best-effort:** Como el audio proviene de búsquedas en YouTube, temas poco conocidos o ausentes en canales `- Topic` pueden emparejarse con otra subida. Usa la búsqueda interactiva (`trackcli "Artista - Canción"`) para revisar y elegir entre los 5 candidatos.
> - **Playlists de Spotify:** Las playlists públicas se leen desde el embed público de Spotify, que expone **hasta 100 canciones**. Playlists privadas o personalizadas no son accesibles.
> - **Apple Music:** Soporta pistas y álbumes públicos (no playlists).
> - **Portada:** Usa la miniatura del video de YouTube (`--embed-thumbnail`), no la carátula de Spotify/Apple Music. Algunas miniaturas fuera de `- Topic` son 16:9 en lugar de cuadradas.

---

## Formatos de audio

TrackCLI no mejora ni inventa calidad de audio: la calidad máxima depende siempre del stream que entregue YouTube (o el sitio de origen). Los tres formatos tienen un comportamiento técnico distinto:

| Formato | Parámetro | Procesamiento real | Miniatura de portada | Uso recomendado |
| :--- | :--- | :--- | :--- | :--- |
| **Opus** | `--format opus` | Remuxea el stream nativo Opus sin recodificar cuando existe (en YouTube suele ser ~128–160 kbps VBR); transcodifica si la fuente no ofrece Opus. | **No** (solo metadatos) | Mejor relación fidelidad/peso en Android, Linux, Windows, VLC, foobar2000, Plexamp. |
| **M4A / AAC** | `--format m4a` | Prefiere el stream nativo `m4a`/`mp4a` (en YouTube, ~128 kbps AAC) para evitar recodificar; recurre a transcodificación si no existe. | **Sí** (miniatura de YouTube) | Reproducción nativa en dispositivos Apple (iPhone, iPad, Mac, CarPlay) sin recodificar. |
| **MP3** *(por defecto)* | `--format mp3` | Recodifica desde `bestaudio` usando FFmpeg LAME VBR 0 (`-q:a 0`, ~245 kbps). Es una transcodificación lossy-a-lossy; archivos más pesados que el origen, elegida para minimizar pérdida adicional. | **Sí** (miniatura de YouTube) | Autorradios USB, reproductores antiguos y equipos/software de DJ que exigen MP3. |

### Guía de selección según tu dispositivo

- **Elige MP3 si:**
  - Necesitas compatibilidad universal en **autorradios** por USB, reproductores antiguos o **equipos/software de DJ** (Rekordbox, Serato, Traktor, CDJs).
  - *Compromiso:* Se recodifica desde una fuente ya comprimida, por lo que pesa más que Opus/M4A sin ganar calidad respecto al origen.

- **Elige M4A (AAC) si:**
  - Tu ecosistema principal es **Apple** (iPhone, iPad, Mac, Apple Watch, CarPlay) y quieres miniatura incrustada sin recodificar en YouTube.
  - *Compromiso:* El stream AAC nativo de YouTube es de ~128 kbps.

- **Elige Opus si:**
  - Escuchas en **Android**, **Linux / Windows** o reproductores modernos (VLC, foobar2000, Poweramp, Musicolet, Plexamp) y quieres el stream original de YouTube sin recodificar con el menor tamaño.
  - *Compromiso:* No incrusta miniatura de portada, y la app nativa de Música en iOS / autorradios antiguos no reproducen `.opus`.

---

## Requisitos

- **Node.js** (versión 20.0 o superior)
- **yt-dlp**
- **FFmpeg**

Comprueba la disponibilidad de las herramientas en tu sistema con:
```bash
trackcli doctor
```

---

## Instalación

### Instalador automático (macOS / Linux)
```bash
curl -fsSL https://raw.githubusercontent.com/01-Menjivar/TrackCLI/v0.3.0/install.sh | bash
```

### Instalador automático (Windows)

En PowerShell (ejecutar primero para permitir la ejecución de scripts si aún no está habilitada):
```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

Luego ejecutar el instalador:
```powershell
irm https://raw.githubusercontent.com/01-Menjivar/TrackCLI/v0.3.0/install.ps1 | iex
```

> **Nota:** Windows bloquea por defecto la ejecución de scripts en PowerShell. Configurar `RemoteSigned` en el ámbito `CurrentUser` (no requiere permisos de administrador) es necesario para que tanto `npm` como el propio comando `trackcli` puedan ejecutarse sin restricciones de seguridad.

### Instalación global con npm
```bash
npm install --global https://github.com/01-Menjivar/TrackCLI/archive/refs/tags/v0.3.0.tar.gz
```

---

## Guía de Uso

### Despacho inteligente (Smart Routing)

TrackCLI detecta automáticamente el tipo de entrada sin necesidad de escribir subcomandos:

```bash
# Búsqueda y descarga directa por nombre
trackcli "Artista - Canción"

# Descarga directa por enlace de canción o álbum
trackcli "https://open.spotify.com/album/<ID_ALBUM>" -o ~/Music

# Procesamiento directo de un listado por lotes
trackcli lista.txt -c 4
```

*(Los subcomandos explícitos `search`, `download` y `batch` se mantienen disponibles para scripts y automatizaciones).*

### Menú interactivo
Inicia el entorno interactivo navegable para buscar canciones, descargar enlaces o álbumes, procesar listas, ajustar configuración o ejecutar diagnósticos sin necesidad de recordar parámetros ni forzar búsquedas inmediatas:
```bash
trackcli
```
*Navega con `↑` / `↓`, confirma con `Enter` y cancela con `Esc` o `q`.*

### Búsqueda por nombre
```bash
# Descarga por defecto en MP3 con portada
trackcli search "Artista - Canción"

# Descarga en Opus (sin recodificar)
trackcli search "Artista - Canción" --format opus

# Descarga sin carátula
trackcli search "Artista - Canción" -m
```

### Descarga por enlace (Pistas y Álbumes)
```bash
# Pista individual de Spotify o Apple Music (se guarda como "Artista - Canción.ext")
trackcli download "https://open.spotify.com/track/<ID_PISTA>"
trackcli download "https://music.apple.com/us/album/<NOMBRE_ALBUM>/<ID_ALBUM>?i=<ID_PISTA>"

# Enlace de YouTube
trackcli download "https://www.youtube.com/watch?v=<ID_VIDEO>"

# Álbum completo (se organiza en subcarpeta "Artista - Álbum/" con pistas "01 - Canción.ext")
trackcli download "https://open.spotify.com/album/<ID_ALBUM>"
trackcli download "https://music.apple.com/us/album/<NOMBRE_ALBUM>/<ID_ALBUM>"

# Playlists públicas (en Spotify públicas: hasta 100 pistas, guardadas en "Playlist/" con "01 - Artista - Canción.ext")
trackcli download "https://open.spotify.com/playlist/<ID_PLAYLIST>"
trackcli download "https://www.youtube.com/playlist?list=<ID_PLAYLIST>"

# Múltiples enlaces simultáneos en una carpeta específica
trackcli download "<URL_1>" "<URL_2>" "<URL_3>" -o ~/Music
```

### Descarga por lotes (archivo .txt)
Procesa un listado de enlaces o nombres (uno por línea):
```bash
trackcli batch lista.txt -o ~/Music -c 4
```

*Ejemplo de `lista.txt`:*
```text
# Enlaces o nombres de canciones
https://open.spotify.com/track/<ID_PISTA>
https://open.spotify.com/album/<ID_ALBUM>
https://music.apple.com/us/album/<NOMBRE_ALBUM>/<ID_ALBUM>
https://www.youtube.com/watch?v=<ID_VIDEO>
Artista Uno - Canción Uno
Artista Dos - Canción Dos
```

### Configuración persistente
Define tus preferencias globales en `config.json` para que se apliquen automáticamente sin tener que repetir flags en cada comando (también configurable interactivamente desde `trackcli` → `Configuración`):

```bash
# Ver configuración activa
trackcli config

# Formato de audio preferido (mp3, m4a u opus)
trackcli config set format opus

# Carpeta de destino predeterminada
trackcli config set output ~/Music

# Concurrencia de descargas en lotes o listas (1 a 6, recomendado: 3)
trackcli config set concurrency 4

# Habilitar o deshabilitar la miniatura de portada en MP3/M4A por defecto (true | false)
trackcli config set cover false

# Sobrescribir archivos existentes por defecto (true | false)
trackcli config set overwrite true

# Descargar playlists completas por defecto al pegar enlaces con &list= (true | false)
trackcli config set playlist true

# Ver ruta del archivo config.json
trackcli config path

# Restablecer valores predeterminados
trackcli config reset
```

---

## Opciones de línea de comandos

| Opción | Alias | Descripción | Valores | Por defecto |
| :--- | :--- | :--- | :--- | :--- |
| `--format` | | Formato de salida del audio. | `opus`, `m4a`, `mp3` | `mp3` |
| `--output` | `-o` | Carpeta de destino donde se guardarán los archivos. | `<directorio>` | `./trackcli-downloads` |
| `--concurrency` | `-c` | Número de descargas simultáneas en colas y álbumes. | `1` a `6` (recomendado: `3`) | `3` |
| `--no-cover` / `--cover` | `-m` | Omite o incrusta la miniatura de YouTube como portada (solo MP3/M4A; los metadatos siempre se escriben). | Booleano | Portada activa |
| `--overwrite` / `--no-overwrite` | `-f` | Sobrescribe u omite archivos si ya existen en el destino. | Booleano | `false` |
| `--playlist` / `--no-playlist` | | Fuerza o desactiva la descarga de playlist completa en URLs con `&list=`. | Booleano | `false` |

---

## Diagnóstico del sistema

```bash
# Verificar estado y versiones de las dependencias externas
trackcli doctor

# Actualizar a la versión más reciente del repositorio
trackcli update
```

---

## Consideraciones legales

- **Naturaleza del software:** TrackCLI es una herramienta de automatización local que procesa metadatos web públicos e interactúa con utilidades del sistema (`yt-dlp` y `ffmpeg`). No aloja, almacena, retransmite ni distribuye archivos de audio.
- **Sin elusión de DRM:** La herramienta no desencripta ni vulnera sistemas de gestión de derechos digitales (DRM); no descarga flujos de audio de los servidores de Spotify ni de Apple Music.
- **Responsabilidad de uso:** El usuario final es el único responsable del uso que dé a la herramienta, de las fuentes a las que acceda y del cumplimiento de la legislación de propiedad intelectual y los términos de servicio aplicables en su territorio.
- **Marcas registradas:** Spotify, Apple Music y YouTube son marcas comerciales de sus respectivos titulares. TrackCLI es un proyecto independiente sin afiliación, patrocinio ni respaldo de dichas entidades.

---

## Licencia

Distribuido bajo licencia [MIT](LICENSE).
