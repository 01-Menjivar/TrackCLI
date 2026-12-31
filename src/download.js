import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { buildYtDlpArgs, expandHomePath, sanitizeMediaUrl, sanitizeSearchQuery } from './args.js';
import { spawnTracked } from './process.js';
import { ytDlpCommand } from './requirements.js';
import { color, createSpinner, endProgress, mark, progress, progressStatus } from './ui.js';

export function isWebUrl(value) {
  if (!value || typeof value !== 'string') return false;
  const cleaned = value.trim().replace(/^['"]+|['"]+$/g, '');
  try {
    const url = new URL(cleaned);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isStreamingUrl(value) {
  if (!isWebUrl(value)) return false;
  try {
    const url = new URL(value);
    const spotify = url.hostname === 'open.spotify.com' && /^\/(?:intl-[a-z-]+\/)?(?:track|album|playlist)\/[^/]+\/?$/i.test(url.pathname);
    const apple = /(^|\.)music\.apple\.com$/i.test(url.hostname)
      && /^\/[a-z]{2}(?:-[a-z]{2})?\/(?:song\/[^/]+\/\d+|album\/(?:[^/]+\/)?\d+)\/?$/i.test(url.pathname);
    return Boolean(spotify || apple);
  } catch {
    return false;
  }
}

function decodeHtml(value = '') {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

export function extractMetaTags(html) {
  const meta = new Map();
  if (!html || typeof html !== 'string') return meta;
  const tagPattern = /<meta\b[^>]*>/gi;
  const attrPattern = /\b(?:property|name)\s*=\s*(["'])(.*?)\1/gi;
  const contentPattern = /\bcontent\s*=\s*(["'])(.*?)\1/i;
  for (const tag of html.match(tagPattern) || []) {
    const contentMatch = tag.match(contentPattern);
    if (!contentMatch) continue;
    const content = decodeHtml(contentMatch[2]).trim();
    for (const match of tag.matchAll(attrPattern)) {
      const key = match[2].toLowerCase();
      if (!meta.has(key)) {
        meta.set(key, content);
      }
    }
  }
  return meta;
}

function metadataContent(html, property) {
  return extractMetaTags(html).get(property.toLowerCase()) || '';
}

function splitArtistAndAlbum(description = '') {
  const parts = description.split(/[·•]/).map((part) => part.trim()).filter(Boolean);
  const year = parts.find((part) => /^\d{4}$/.test(part)) || '';
  const artist = parts.find((part) => !/^(song|single|album|\d{4})$/i.test(part)) || '';
  const album = parts.find((part) => part !== artist && !/^(song|single|album|\d{4})$/i.test(part)) || '';
  return { artist, album, year };
}

export function parseDurationToSeconds(duration) {
  if (!duration) return 0;
  if (typeof duration === 'number') return Math.max(0, Math.round(duration));
  const str = String(duration).trim();

  const isoMatch = str.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (isoMatch) {
    const hours = Number(isoMatch[1] || 0);
    const minutes = Number(isoMatch[2] || 0);
    const seconds = Number(isoMatch[3] || 0);
    return Math.round(hours * 3600 + minutes * 60 + seconds);
  }

  const parts = str.split(':').map(Number);
  if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }

  if (/^\d+$/.test(str)) {
    const num = Number(str);
    return num > 10000 ? Math.round(num / 1000) : num;
  }

  return 0;
}

function structuredMusicMetadata(html, service = 'Spotify') {
  const scriptPattern = /<script\b[^>]*type\s*=\s*(["'])application\/ld\+json\1[^>]*>([\s\S]*?)<\/script>/gi;
  const visit = (value) => {
    if (!value || typeof value !== 'object') return null;
    if (Array.isArray(value)) {
      for (const item of value) {
        const match = visit(item);
        if (match) return match;
      }
      return null;
    }
    const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
    if (types.includes('MusicRecording')) {
      const artist = value.byArtist?.name || (Array.isArray(value.byArtist) ? value.byArtist[0]?.name : '') || value.author?.name || value.creator?.name || '';
      return {
        title: value.name || '',
        artist,
        album: value.inAlbum?.name || '',
        year: String(value.datePublished || '').match(/^\d{4}/)?.[0] || '',
        duration: value.duration || '',
        durationSeconds: parseDurationToSeconds(value.duration),
        track: value.position ? String(value.position) : '',
        genre: Array.isArray(value.genre) ? value.genre.join(', ') : (value.genre || ''),
      };
    }
    if (types.includes('MusicAlbum') || types.includes('MusicPlaylist')) {
      const albumTitle = value.name || '';
      const albumArtist = value.byArtist?.name || (Array.isArray(value.byArtist) ? value.byArtist[0]?.name : '') || value.author?.name || '';
      const albumYear = String(value.datePublished || '').match(/^\d{4}/)?.[0] || '';
      const albumGenre = Array.isArray(value.genre) ? value.genre.join(', ') : (value.genre || '');
      const rawTracks = Array.isArray(value.track) ? value.track : (Array.isArray(value.itemListElement) ? value.itemListElement : []);
      const tracks = [];

      for (let i = 0; i < rawTracks.length; i++) {
        const tr = rawTracks[i];
        const trName = tr.name || tr.item?.name || '';
        if (!trName) continue;
        const trArtist = tr.byArtist?.name || (Array.isArray(tr.byArtist) ? tr.byArtist[0]?.name : '') || tr.author?.name || albumArtist;
        const trDuration = tr.duration || tr.item?.duration || '';
        const trPosition = tr.position || tr.item?.position || (i + 1);
        tracks.push({
          service,
          title: trName,
          artist: trArtist,
          album: albumTitle,
          albumArtist,
          year: albumYear,
          track: `${trPosition}/${rawTracks.length}`,
          genre: albumGenre,
          durationSeconds: parseDurationToSeconds(trDuration),
          query: `${trArtist} ${trName}`,
        });
      }

      if (albumTitle && tracks.length > 0) {
        return {
          isAlbum: true,
          service,
          title: albumTitle,
          artist: albumArtist,
          year: albumYear,
          genre: albumGenre,
          tracks,
        };
      }
    }
    for (const child of Object.values(value)) {
      const match = visit(child);
      if (match) return match;
    }
    return null;
  };

  for (const match of html.matchAll(scriptPattern)) {
    try {
      const metadata = visit(JSON.parse(match[2]));
      if (metadata) return metadata;
    } catch {
      // A malformed JSON-LD block should not prevent the Open Graph fallback.
    }
  }
  return null;
}

function parseSpotifyEmbedEntity(html) {
  if (!html || typeof html !== 'string') return null;
  const match = html.match(/<script\b[^>]*id\s*=\s*(["'])__NEXT_DATA__\1[^>]*>([\s\S]*?)<\/script>/i);
  if (!match) return null;
  try {
    const data = JSON.parse(match[2]);
    return data?.props?.pageProps?.state?.data?.entity || null;
  } catch {
    return null;
  }
}

function spotifyMetadata(title, description) {
  const cleanedDesc = description.replace(/^(?:Listen to|Escucha|Écoutez|Hören Sie)\s+.+?\s+(?:on Spotify|en Spotify|sur Spotify)\.\s*/i, '');
  const parts = cleanedDesc.split(/[·•]/).map((part) => part.trim()).filter(Boolean);
  const remaining = parts.filter((part) => part.localeCompare(title, undefined, { sensitivity: 'accent' }) !== 0);
  const year = remaining.find((part) => /^\d{4}$/.test(part)) || '';
  const musicParts = remaining.filter((part) => !/^(song|single|canción|sencillo|pista|track|\d{4})$/i.test(part));
  return { artist: musicParts[0] || '', album: musicParts[1] || '', year };
}

function appleMetadata(title, description) {
  const generic = splitArtistAndAlbum(description);
  const byArtist = description.match(/\bby\s+(.+?)(?:\s+on\s+Apple\s+Music|$)/i)?.[1]?.trim();
  return { ...generic, artist: byArtist || generic.artist };
}

const USER_AGENT = 'TrackCLI (+https://github.com/01-Menjivar/TrackCLI)';
export const MAX_CACHE_ENTRIES = 250;
const metadataCache = new Map();
const searchCache = new Map();

export function setBoundedCache(cache, key, value, maxEntries = MAX_CACHE_ENTRIES) {
  if (!cache.has(key) && cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

export function resetMetadataCache() {
  metadataCache.clear();
}

export function resetSearchCache() {
  searchCache.clear();
}

const MAX_HTML_PAGE_BYTES = 2 * 1024 * 1024; // 2 MiB

async function fetchStreamingPage(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(6_000),
  });
  if (!response.ok) throw new Error(`Service responded with status ${response.status}.`);

  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    return text.slice(0, MAX_HTML_PAGE_BYTES);
  }

  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    totalBytes += value.byteLength;
    if (totalBytes >= MAX_HTML_PAGE_BYTES) {
      await reader.cancel().catch(() => {});
      break;
    }
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    const slice = totalBytes - offset >= chunk.byteLength ? chunk : chunk.slice(0, totalBytes - offset);
    combined.set(slice, offset);
    offset += slice.byteLength;
  }
  return new TextDecoder().decode(combined);
}

export async function resolveStreamingMetadata(url) {
  let urlObject;
  try {
    urlObject = new URL(url);
  } catch {
    return null;
  }
  const cleanUrl = url.split('?')[0] + (urlObject.searchParams.get('i') ? `?i=${urlObject.searchParams.get('i')}` : '');
  if (metadataCache.has(cleanUrl)) {
    return metadataCache.get(cleanUrl);
  }

  const promise = (async () => {
    if (urlObject.hostname === 'open.spotify.com') {
      try {
        const html = await fetchStreamingPage(url);
        const structured = structuredMusicMetadata(html, 'Spotify');
        if (structured?.isAlbum) {
          return structured;
        }

        const metaTags = extractMetaTags(html);
        let title = structured?.title || metaTags.get('og:title') || metaTags.get('twitter:title') || '';
        const description = metaTags.get('og:description') || metaTags.get('twitter:description') || '';
        const parsed = spotifyMetadata(title, description);

        let artist = structured?.artist || parsed.artist;
        let album = structured?.album || parsed.album;
        let year = structured?.year || parsed.year;
        let durationSeconds = structured?.durationSeconds || 0;
        const track = structured?.track || '';
        const genre = structured?.genre || '';

        const spotifyMatch = urlObject.pathname.match(/^\/(?:intl-[a-z-]+\/)?(track|album|playlist)\/([^/]+)/i);
        const spotifyKind = spotifyMatch?.[1]?.toLowerCase() || '';
        const spotifyId = spotifyMatch?.[2] || '';

        // Spotify's standard pages often omit JSON-LD album/playlist tracklists or track durations;
        // the public embed page exposes them reliably in __NEXT_DATA__.
        if (spotifyId && (spotifyKind === 'album' || spotifyKind === 'playlist' || !durationSeconds || !title || !artist)) {
          try {
            const embedHtml = await fetchStreamingPage(`https://open.spotify.com/embed/${spotifyKind}/${encodeURIComponent(spotifyId)}`);
            const entity = parseSpotifyEmbedEntity(embedHtml);
            if (entity?.type === 'playlist' && Array.isArray(entity.trackList) && entity.trackList.length > 0) {
              const playlistTitle = entity.name || title || 'Spotify Playlist';
              const playlistCreator = String(entity.subtitle || artist || '').replace(/\u00a0/g, ' ').trim();
              const tracks = entity.trackList
                .filter((tr) => tr?.title)
                .map((tr, idx, arr) => {
                  const trArtist = String(tr.subtitle || '').replace(/\u00a0/g, ' ').trim();
                  return {
                    service: 'Spotify',
                    isPlaylistTrack: true,
                    playlistName: playlistTitle,
                    title: tr.title,
                    artist: trArtist,
                    album: '',
                    albumArtist: '',
                    year: '',
                    track: `${idx + 1}/${arr.length}`,
                    genre: '',
                    durationSeconds: typeof tr.duration === 'number'
                      ? Math.round(tr.duration / 1000)
                      : parseDurationToSeconds(tr.duration),
                    query: trArtist ? `${trArtist} ${tr.title}` : tr.title,
                  };
                });
              if (tracks.length > 0) {
                return {
                  isPlaylist: true,
                  service: 'Spotify',
                  title: playlistTitle,
                  artist: playlistCreator,
                  year: '',
                  genre: '',
                  tracks,
                };
              }
            } else if (entity?.type === 'album' && Array.isArray(entity.trackList) && entity.trackList.length > 0) {
              const albumTitle = entity.name || title;
              const albumArtist = String(entity.subtitle || artist || '').replace(/\u00a0/g, ' ').trim();
              const albumYear = String(entity.releaseDate?.isoString || '').match(/^\d{4}/)?.[0] || year || '';
              const tracks = entity.trackList
                .filter((tr) => tr?.title)
                .map((tr, idx, arr) => {
                  const trArtist = String(tr.subtitle || albumArtist).replace(/\u00a0/g, ' ').trim();
                  return {
                    service: 'Spotify',
                    title: tr.title,
                    artist: trArtist,
                    album: albumTitle,
                    albumArtist,
                    year: albumYear,
                    track: `${idx + 1}/${arr.length}`,
                    genre: '',
                    durationSeconds: typeof tr.duration === 'number'
                      ? Math.round(tr.duration / 1000)
                      : parseDurationToSeconds(tr.duration),
                    query: trArtist ? `${trArtist} ${tr.title}` : tr.title,
                  };
                });
              if (tracks.length > 0) {
                return {
                  isAlbum: true,
                  service: 'Spotify',
                  title: albumTitle,
                  artist: albumArtist,
                  year: albumYear,
                  genre: '',
                  tracks,
                };
              }
            } else if (entity?.type === 'track') {
              if (!title && entity.name) title = entity.name;
              if (!artist) {
                artist = entity.artists?.map((a) => a?.name).filter(Boolean).join(', ') || entity.subtitle || '';
              }
              if (!year) {
                year = String(entity.releaseDate?.isoString || '').match(/^\d{4}/)?.[0] || '';
              }
              if (!durationSeconds && entity.duration) {
                durationSeconds = typeof entity.duration === 'number'
                  ? Math.round(entity.duration / 1000)
                  : parseDurationToSeconds(entity.duration);
              }
            }
          } catch {
            // Ignore embed fallback failure
          }
        }

        if (!title || !artist) {
          try {
            const oembedRes = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`, {
              signal: AbortSignal.timeout(5_000),
            });
            if (oembedRes.ok) {
              const oembedData = await oembedRes.json();
              if (!title) title = oembedData.title || '';
              if (!artist && oembedData.author_name) artist = oembedData.author_name;
            }
          } catch {
            // Ignore oEmbed failure
          }
        }

        const query = artist && title ? `${artist} ${title}` : (title || url);
        return {
          service: 'Spotify',
          title: title || 'Spotify track',
          artist: artist || '',
          album: album || '',
          albumArtist: artist || '',
          year: year || '',
          track,
          genre,
          durationSeconds,
          query,
        };
      } catch {
        return null;
      }
    }

  if (/(^|\.)music\.apple\.com$/i.test(urlObject.hostname)) {
    const hasTrackParam = Boolean(urlObject.searchParams.get('i') || urlObject.pathname.includes('/song/'));
    const trackId = urlObject.searchParams.get('i') || urlObject.pathname.match(/\/(?:song|album)(?:\/[^/]+)?\/(\d+)/i)?.[1];
    const albumId = urlObject.pathname.match(/\/album\/(?:[^/]+\/)?(\d+)/i)?.[1];
    const country = urlObject.pathname.match(/^\/([a-z]{2})(?:-[a-z]{2})?\//i)?.[1] || 'us';

    // Álbum completo de Apple Music
    if (!hasTrackParam && albumId) {
      try {
        const itunesAlbumRes = await fetch(`https://itunes.apple.com/lookup?id=${albumId}&entity=song&country=${country}`, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(8_000),
        });
        if (itunesAlbumRes.ok) {
          const data = await itunesAlbumRes.json();
          if (data.results && data.results.length > 0) {
            const collection = data.results.find((r) => r.wrapperType === 'collection') || data.results[0];
            const tracks = data.results.filter((r) => r.wrapperType === 'track');
            const albumTitle = collection.collectionName || '';
            const albumArtist = collection.artistName || '';
            const albumYear = collection.releaseDate ? String(collection.releaseDate).slice(0, 4) : '';
            const albumGenre = collection.primaryGenreName || '';

            if (tracks.length > 0) {
              return {
                isAlbum: true,
                service: 'Apple Music',
                title: albumTitle,
                artist: albumArtist,
                year: albumYear,
                genre: albumGenre,
                tracks: tracks.map((tr) => ({
                  service: 'Apple Music',
                  title: tr.trackName,
                  artist: tr.artistName || albumArtist,
                  album: tr.collectionName || albumTitle,
                  albumArtist: tr.collectionArtistName || albumArtist,
                  year: tr.releaseDate ? String(tr.releaseDate).slice(0, 4) : albumYear,
                  track: tr.trackNumber ? `${tr.trackNumber}/${tr.trackCount || tracks.length}` : '',
                  disc: tr.discNumber ? `${tr.discNumber}/${tr.discCount || 1}` : '',
                  genre: tr.primaryGenreName || albumGenre,
                  durationSeconds: tr.trackTimeMillis ? Math.round(tr.trackTimeMillis / 1000) : 0,
                  query: `${tr.artistName || albumArtist} ${tr.trackName}`,
                })),
              };
            }
          }
        }
      } catch {
        // Fallback to web scraping
      }
    }

    if (trackId) {
      try {
        const itunesRes = await fetch(`https://itunes.apple.com/lookup?id=${trackId}&country=${country}`, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(6_000),
        });
        if (itunesRes.ok) {
          const data = await itunesRes.json();
          if (data.results && data.results.length > 0) {
            const item = data.results.find((r) => r.wrapperType === 'track') || data.results[0];
            const title = item.trackName || item.collectionName || '';
            const artist = item.artistName || '';
            const album = item.collectionName || '';
            const albumArtist = item.collectionArtistName || item.artistName || '';
            const year = item.releaseDate ? String(item.releaseDate).slice(0, 4) : '';
            const track = item.trackNumber ? `${item.trackNumber}/${item.trackCount || ''}` : '';
            const disc = item.discNumber ? `${item.discNumber}/${item.discCount || ''}` : '';
            const genre = item.primaryGenreName || '';
            const durationSeconds = item.trackTimeMillis ? Math.round(item.trackTimeMillis / 1000) : 0;
            if (title) {
              return {
                service: 'Apple Music',
                title,
                artist,
                album,
                albumArtist,
                year,
                track,
                disc,
                genre,
                durationSeconds,
                query: artist ? `${artist} ${title}` : title,
              };
            }
          }
        }
      } catch {
        // Fallback to web scraping if API is unreachable
      }
    }

    try {
      const html = await fetchStreamingPage(url);
      const structured = structuredMusicMetadata(html, 'Apple Music');
      if (structured?.isAlbum) {
        return structured;
      }

      const metaTags = extractMetaTags(html);
      const title = structured?.title || metaTags.get('og:title') || metaTags.get('twitter:title') || '';
      const description = metaTags.get('og:description') || metaTags.get('twitter:description') || '';
      const parsed = appleMetadata(title, description);
      const artist = structured?.artist || parsed.artist;
      const album = structured?.album || parsed.album;
      const year = structured?.year || parsed.year;
      const durationSeconds = structured?.durationSeconds || 0;
      const track = structured?.track || '';
      const genre = structured?.genre || '';

      if (title) {
        return {
          service: 'Apple Music',
          title,
          artist: artist || '',
          album: album || '',
          albumArtist: artist || '',
          year: year || '',
          track,
          genre,
          durationSeconds,
          query: artist ? `${artist} ${title}` : title,
        };
      }
    } catch {
      // Fallback to URL slug
    }

    const slug = urlObject.pathname.match(/\/(?:album|song)\/([a-z0-9-]+)\/\d+/i)?.[1];
    if (slug) {
      const title = slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      return {
        service: 'Apple Music',
        title,
        artist: '',
        album: '',
        albumArtist: '',
        year: '',
        track: '',
        genre: '',
        durationSeconds: 0,
        query: title,
      };
    }
  }

  return null;
  })();

  setBoundedCache(metadataCache, cleanUrl, promise);
  try {
    const result = await promise;
    // Do not remember failures: a transient network error should be retried on the next lookup.
    if (!result) metadataCache.delete(cleanUrl);
    return result;
  } catch (err) {
    metadataCache.delete(cleanUrl);
    return null;
  }
}

export function escapeRegex(string) {
  return String(string).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function scoreAudioCandidate(song, query = '', targetDurationSeconds = 0, artist = '') {
  let score = 100;
  const title = (song.title || '').toLowerCase();
  const uploader = (song.uploader || '').toLowerCase();
  const channel = (song.channel || '').toLowerCase();
  const q = query.toLowerCase();
  // Whole-word match so e.g. "Slowdive" does not count as asking for "slow".
  const qWords = new Set(q.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const qHas = (phrase) => {
    if (!phrase.includes(' ')) return qWords.has(phrase);
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(phrase)}($|[^\\p{L}\\p{N}])`, 'iu').test(q);
  };

  // 1. Penalizaciones MUY severas para videoclips y contenido audiovisual con ruidos/diálogos externos
  // (Incluso si están en el canal oficial del artista, los videoclips suelen contener diálogos, efectos sonoros o pausas)
  if (/\b(official\s+video|official\s+music\s+video|video\s+oficial|v[ií]deo\s+oficial|music\s+video|videoclip|video\s+clip|v[ií]deo\s+musical|video\s+musical)\b/i.test(title)) {
    score -= 350;
  }
  if (/\b(m\/?v|official\s+mv)\b/i.test(title)) {
    score -= 300;
  }
  if (/\b(behind\s+the\s+scenes|making\s+of|trailer|teaser|entrevista|interview|reaction|reacci[oó]n|parodia|parody|review)\b/i.test(title)) {
    score -= 400;
  }
  if (/\b(short|shorts|#shorts|tiktok)\b/i.test(title)) {
    score -= 400;
  }
  if (!qHas('slow') && !qHas('slowed') && !qHas('reverb') && !qHas('loop') && !qHas('sped') && !qHas('nightcore')) {
    if (/\b(slowed|reverb|sped\s+up|nightcore|pitch|\d+d\s+audio|bass\s+boost(ed)?|10\s*hours?|1\s*hour|10\s*min\s*loop|hour\s+loop)\b/i.test(title)) {
      score -= 300;
    }
  }
  if (!qHas('cover') && !qHas('karaoke') && !qHas('instrumental')) {
    if (/\b(karaoke|instrumental|playback|backing\s+track|tutorial|piano\s+cover|guitar\s+cover|drum\s+cover|\bcover\b)\b/i.test(title)) {
      score -= 250;
    }
  }
  if (!qHas('live') && !qHas('en vivo') && !qHas('concierto') && !qHas('unplugged') && !qHas('acustico') && !qHas('acústico')) {
    if (/\b(live|en\s+vivo|en\s+directo|concierto|concert|tour|unplugged|ac[uú]stico|acoustic|festival)\b/i.test(title)) {
      score -= 180;
    }
  }

  // Penalización estricta de Remixes y Ediciones no solicitadas
  const qHasRemix = /\b(remix|mix|club|edit|vip|mashup|bootleg|flip|rework|acoustic|acustico|acústico|unplugged)\b/i.test(q);
  if (!qHasRemix) {
    if (/\b(remix|club\s+mix|extended\s+mix|vip\s+mix|dance\s+mix|bootleg|flip|rework|mashup)\b/i.test(title)) {
      score -= 220;
    }
  }

  // Preferencia de versiones explícitas vs. Clean / Radio Edit no solicitados
  const qHasClean = /\b(clean|radio\s+edit|censored|censurado)\b/i.test(q);
  if (!qHasClean) {
    if (/\b(clean\s+version|clean\s+edit|\bclean\b|radio\s+edit|censored|edited\s+version)\b/i.test(title)) {
      score -= 150;
    }
  }

  // 2. PRIORIDAD MÁXIMA Y AGRESIVA A FUENTES OFICIALES (YouTube Music Art Tracks y Canales del Artista)
  const isTopicChannel = uploader.endsWith(' - topic') || channel.endsWith(' - topic');
  if (isTopicChannel) {
    score += 250; // Fuente oficial de YouTube Music (audio directo provisto por discográfica / sello)
  }

  const queryParts = q.split(/[-–—]/).map((p) => p.trim()).filter(Boolean);
  const potentialArtist = String(artist || '').trim().toLowerCase() || (queryParts.length >= 2 ? queryParts[0] : '');
  const isOfficialArtistChannel = (potentialArtist && (uploader.includes(potentialArtist) || channel.includes(potentialArtist))) ||
    uploader.includes('vevo') || channel.includes('vevo') ||
    /\bofficial\b/.test(uploader) || /\bofficial\b/.test(channel);

  if (isOfficialArtistChannel && !isTopicChannel) {
    score += 120; // Canal oficial del artista / VEVO
  }

  // 3. Verificación cruzada de duración (clave para confirmar la pista de estudio idéntica a Spotify/Apple)
  const candidateSeconds = parseDurationToSeconds(song.duration);
  if (targetDurationSeconds > 0 && candidateSeconds > 0) {
    const diff = Math.abs(candidateSeconds - targetDurationSeconds);
    if (diff <= 2) {
      score += 250; // Coincidencia exacta (±2s) con la duración oficial de estudio
    } else if (diff <= 5) {
      score += 140; // Coincidencia muy cercana (±5s)
    } else if (diff <= 10) {
      score += 40; // Coincidencia aceptable
    } else if (diff >= 30) {
      score -= 300; // Versión con intro/diálogo de videoclip, escenas o extendida
    } else if (diff >= 15) {
      score -= 150; // Discrepancia notable de duración
    }
  } else if (candidateSeconds > 0) {
    if (candidateSeconds < 45 || candidateSeconds > 720) score -= 150;
    else if (candidateSeconds >= 90 && candidateSeconds <= 360) score += 15;
  }

  // 4. Calidad del título (bonificación a títulos limpios oficiales de Art Tracks)
  const isCleanTitle = !/\b(lyrics?|letra|vietsub|subtitulado|sub\s+esp|full\s+song|descargar|video|visualizer|audio)\b/i.test(title);
  if (isCleanTitle && isTopicChannel) {
    score += 50; // Título limpio oficial (solo el nombre de la pista)
  }

  // Bonificaciones secundarias para versiones de audio etiquetadas
  if (/\b(official\s+audio|audio\s+oficial|official\s+audio\s+track|official\s+track)\b/i.test(title)) {
    score += 40;
  } else if (/\b(audio|audio\s+original)\b/i.test(title)) {
    score += 25;
  }
  if (/\b(visualizer|official\s+visualizer|visualiser)\b/i.test(title)) {
    score += 20;
  }
  if (/\b(lyric\s+video|official\s+lyric\s+video|lyrics?\s+video|letra|lyrics?)\b/i.test(title)) {
    score += 10;
  }
  if (/\b(remaster(ed)?|original\s+mix|studio\s+version|album\s+version)\b/i.test(title)) {
    score += 30;
  }

  // 5. Relevancia léxica con términos de búsqueda
  const qTokens = q.split(/\s+/).filter((t) => t.length > 2 && !['audio', 'official', 'video', 'lyrics'].includes(t));
  for (const token of qTokens) {
    if (title.includes(token)) score += 15;
    if (uploader.includes(token) || channel.includes(token)) score += 10;
  }

  return score;
}

async function fetchCandidates(searchQuery) {
  const args = [
    '--no-config',
    '--flat-playlist', '--no-warnings',
    '--print', '%(id)s\t%(title)s\t%(uploader)s\t%(duration_string)s\t%(channel)s',
    '--', searchQuery,
  ];
  const child = spawnTracked(ytDlpCommand, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: Boolean(process.platform === 'win32' && process.env.TRACKCLI_TEST_SHELL),
  });
  let output = '';
  let failure = '';
  const MAX_SEARCH_OUTPUT = 512 * 1024;
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    if (output.length < MAX_SEARCH_OUTPUT) output += chunk;
  });
  child.stderr.on('data', (chunk) => {
    if (failure.length < 64 * 1024) failure += chunk;
  });

  await new Promise((resolveSearch, rejectSearch) => {
    child.on('error', rejectSearch);
    child.on('close', (status) => status === 0 ? resolveSearch() : rejectSearch(new Error(failure.trim() || 'Could not search for that song.')));
  });

  return output.trim().split(/\r?\n/).filter(Boolean).map((line) => {
    const [id, title, uploader, duration, channel] = line.split('\t');
    return {
      id,
      title: title || 'Untitled',
      uploader: uploader || 'Unknown Channel',
      duration: duration || '?',
      channel: channel || uploader || '',
    };
  }).filter((song) => song.id && song.id !== 'NA').map((song) => ({
    ...song,
    url: `https://www.youtube.com/watch?v=${song.id}`,
  }));
}

async function executeSongSearch(query, limit = 5, targetDurationSeconds = 0, artist = '') {
  const cleanQuery = sanitizeSearchQuery(query);
  let candidates = await fetchCandidates(`ytsearch${limit}:${cleanQuery}`);

  if (!candidates.length && !cleanQuery.toLowerCase().includes('audio')) {
    candidates = await fetchCandidates(`ytsearch${limit}:${cleanQuery} audio`);
  }

  const scored = candidates.map((song) => ({
    ...song,
    score: scoreAudioCandidate(song, query, targetDurationSeconds, artist),
  }));

  scored.sort((a, b) => b.score - a.score);
  return scored;
}

export async function searchSongs(query, limit = 5, targetDurationSeconds = 0, artist = '') {
  const cacheKey = `${String(query).trim().toLowerCase()}:::${limit}:::${targetDurationSeconds}:::${String(artist).trim().toLowerCase()}`;
  if (searchCache.has(cacheKey)) {
    return searchCache.get(cacheKey);
  }
  const promise = executeSongSearch(query, limit, targetDurationSeconds, artist);
  setBoundedCache(searchCache, cacheKey, promise);
  try {
    return await promise;
  } catch (err) {
    searchCache.delete(cacheKey);
    throw err;
  }
}

export async function findBestAudioSong(query, targetDurationSeconds = 0, artist = '') {
  const results = await searchSongs(query, 5, targetDurationSeconds, artist);
  if (!results.length) {
    throw new Error('No audio results found for that search. Try searching with title and artist.');
  }
  return results[0];
}

export async function readQueue(filename, options = {}) {
  let content;
  try {
    content = await readFile(filename, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Cannot find file: ${filename}`);
    throw error;
  }
  const urls = content
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^['"]+|['"]+$/g, ''))
    .filter((line) => line && !line.startsWith('#'))
    .map((entry) => isWebUrl(entry) ? sanitizeMediaUrl(entry, options) : sanitizeSearchQuery(entry));
  if (!urls.length) throw new Error('The list contains no links. Add one per line.');
  return urls;
}

export async function fileExistsAndNotEmpty(filePath) {
  try {
    const s = await stat(filePath);
    return s.size > 0;
  } catch {
    return false;
  }
}

export async function mapConcurrent(items, limit, fn) {
  if (!items.length) return [];
  const concurrency = Math.max(1, Math.min(limit, items.length));
  const results = new Array(items.length);
  let currentIndex = 0;

  const workers = Array.from({ length: concurrency }, async () => {
    while (currentIndex < items.length) {
      const index = currentIndex++;
      results[index] = await fn(items[index], index);
    }
  });

  await Promise.all(workers);
  return results;
}

export const DEFAULT_CONCURRENCY = 3;
export const MAX_CONCURRENCY = 6;

export function normalizeConcurrency(val, fallback = DEFAULT_CONCURRENCY) {
  const parsed = parseInt(val, 10);
  if (isNaN(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, MAX_CONCURRENCY);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function formatYtDlpError(rawFailure, status, signal) {
  const failure = (rawFailure || '').trim();
  if (/HTTP Error 429|Too Many Requests/i.test(failure)) {
    return 'YouTube has temporarily rate-limited requests (HTTP 429). Reduce concurrency with -c 2 or wait a few minutes.';
  }
  if (/Sign in to confirm you(?:['’]re| are) not a bot/i.test(failure)) {
    return 'YouTube requires bot verification. Disable your VPN/proxy, reduce concurrency with -c 2, or configure cookies in ~/.config/yt-dlp/config (--cookies-from-browser <browser>).';
  }
  if (/HTTP Error 403: Forbidden/i.test(failure)) {
    return 'Access denied by YouTube (HTTP 403). Update yt-dlp (e.g. pip install -U "yt-dlp[default]" or brew upgrade yt-dlp), run "yt-dlp --rm-cache-dir", and check your VPN/connection.';
  }
  if (/not recognized as an internal or external command|operable program or batch file/i.test(failure)) {
    return 'External dependency failed to execute (command not found in PATH or shell syntax error). Run "trackcli doctor" to verify dependencies.';
  }
  return failure || `yt-dlp exited with code ${status ?? signal}.`;
}

export async function resolveBatchEntries(entries, options = {}, onProgress = null) {
  const concurrency = Math.max(1, Math.min(normalizeConcurrency(options.concurrency), 3));
  let resolvedCount = 0;
  const sanitizedEntries = entries.map((entry) => {
    if (typeof entry !== 'string') return entry;
    return isWebUrl(entry) ? sanitizeMediaUrl(entry, options) : sanitizeSearchQuery(entry);
  });

  const rawResults = await mapConcurrent(sanitizedEntries, concurrency, async (entry) => {
    let job = null;
    if (isStreamingUrl(entry)) {
      const meta = await resolveStreamingMetadata(entry);
      if ((meta?.isAlbum || meta?.isPlaylist) && meta.tracks?.length) {
        const collectionConcurrency = concurrency;
        const collectionJobs = await mapConcurrent(meta.tracks, collectionConcurrency, async (tr) => {
          const trackMetadata = meta.isPlaylist
            ? {
                ...tr,
                isPlaylistTrack: true,
                playlistName: meta.title || tr.playlistName,
              }
            : {
                ...tr,
                isAlbumTrack: true,
                album: meta.title || tr.album,
                albumArtist: meta.artist || tr.albumArtist || tr.artist,
              };
          try {
            const song = await findBestAudioSong(tr.query, tr.durationSeconds || 0, tr.artist);
            return {
              url: song.url,
              metadata: trackMetadata,
              display: `${tr.title} · ${tr.artist || song.uploader} [${meta.service} - ${meta.title}]`,
            };
          } catch {
            return {
              url: `ytsearch1:${tr.query} audio`,
              metadata: trackMetadata,
              display: `${tr.title} (direct search) [${meta.title}]`,
            };
          }
        });
        resolvedCount++;
        const kindLabel = meta.isPlaylist ? 'Playlist' : 'Album';
        if (onProgress) onProgress(resolvedCount, entries.length, { display: `${kindLabel}: ${meta.title} (${meta.tracks.length} tracks)` }, entry);
        return collectionJobs;
      }

      if (meta && meta.query) {
        try {
          const song = await findBestAudioSong(meta.query, meta.durationSeconds || 0, meta.artist);
          job = {
            url: song.url,
            metadata: meta,
            display: `${meta.title} · ${meta.artist || song.uploader} [${meta.service}]`,
          };
        } catch {
          job = {
            url: `ytsearch1:${meta.query} audio`,
            metadata: meta,
            display: `${meta.title} (direct search)`,
          };
        }
      }
    } else if (isWebUrl(entry)) {
      job = { url: entry, display: entry };
    } else {
      try {
        const song = await findBestAudioSong(entry);
        job = {
          url: song.url,
          display: `${song.title} · ${song.uploader}`,
        };
      } catch {
        job = {
          url: `ytsearch1:${entry} audio`,
          display: `${entry} (direct search)`,
        };
      }
    }

    resolvedCount++;
    if (onProgress) {
      onProgress(resolvedCount, entries.length, job, entry);
    }
    return job;
  });

  return rawResults.flat().filter(Boolean);
}

function extractDestinationPath(raw) {
  return raw.replace(/^\[(?:download|ExtractAudio)\]\s+(?:Destination|Deleting original file)\s*:?\s*/i, '').trim();
}

export async function downloadOne(url, options = {}, position) {
  const outputDir = resolve(expandHomePath(options.output || 'trackcli-downloads'));
  await mkdir(outputDir, { recursive: true });

  const args = buildYtDlpArgs(url, { ...options, output: outputDir });
  const child = spawnTracked(ytDlpCommand, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: Boolean(process.platform === 'win32' && process.env.TRACKCLI_TEST_SHELL),
  });
  let title = url;
  let filePath = '';
  let failure = '';
  const errorLines = [];
  let sawProgress = false;
  let skipped = false;
  const isConcurrent = Boolean(options.isConcurrent);
  const formatLabel = String(options.format || 'mp3').toUpperCase();

  const processLine = (line, isError = false) => {
    if (!line) return;
    if (/has already been downloaded/i.test(line)) {
      skipped = true;
      const alreadyMatch = line.match(/^\[download\]\s+(.+?)\s+has already been downloaded/i);
      if (alreadyMatch && title === url) {
        filePath = alreadyMatch[1].trim();
        title = basename(filePath);
      }
    }
    if (line.startsWith('[download]')) {
      const progressMatch = line.match(/\[download\]\s+([\d.]+)%(?:\s+of\s+~?([^\s]+))?(?:\s+at\s+([^\s]+))?(?:\s+ETA\s+([^\s]+))?/i);
      if (progressMatch) {
        if (!isConcurrent) {
          sawProgress = true;
          const percent = progressMatch[1];
          const size = progressMatch[2];
          const speed = progressMatch[3];
          const eta = progressMatch[4];
          progress(percent, {
            label: `${position} ${title}`,
            speed,
            eta,
            size,
          });
        }
        return;
      }
    }
    if (/^\[download\]\s+Destination:/i.test(line)) {
      filePath = extractDestinationPath(line);
      title = basename(filePath);
    } else if (/^\[ExtractAudio\]\s+Destination:/i.test(line)) {
      filePath = extractDestinationPath(line);
      title = basename(filePath);
      if (!isConcurrent) {
        sawProgress = true;
        progressStatus(`Converting to ${formatLabel}…`, `${position} ${title}`);
      }
    } else if (/^\[ExtractAudio\]/i.test(line)) {
      if (!isConcurrent) {
        sawProgress = true;
        progressStatus(`Converting to ${formatLabel}…`, `${position} ${title}`);
      }
    } else if (/^\[Metadata\]/i.test(line)) {
      if (!isConcurrent) {
        sawProgress = true;
        progressStatus('Writing metadata…', `${position} ${title}`);
      }
    } else if (/^\[(?:ThumbnailsConvertor|EmbedThumbnail)\]/i.test(line)) {
      if (!isConcurrent) {
        sawProgress = true;
        progressStatus('Embedding cover art…', `${position} ${title}`);
      }
    }
    if (isError || /^ERROR:/i.test(line)) {
      const cleaned = line.replace(/^ERROR:\s*/i, '').trim();
      if (cleaned) {
        errorLines.push(cleaned);
        failure = errorLines.join(' ');
      }
    }
  };
  const attachLines = (stream, isError) => {
    let buffered = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffered += chunk;
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop();
      lines.forEach((line) => processLine(line, isError));
    });
    stream.on('end', () => processLine(buffered, isError));
  };
  attachLines(child.stdout, false);
  attachLines(child.stderr, true);

  return new Promise((resolveDownload, rejectDownload) => {
    child.on('error', rejectDownload);
    child.on('close', (status, signal) => {
      if (sawProgress) endProgress();
      const resolvedDir = filePath ? dirname(resolve(outputDir, filePath)) : outputDir;
      if (status === 0) resolveDownload({ title, url, skipped, outputDir: resolvedDir });
      else rejectDownload(new Error(formatYtDlpError(failure, status, signal)));
    });
  });
}

// Repeated URLs would race to write the same file when downloading concurrently.
function dedupeJobs(jobs) {
  const seen = new Set();
  return jobs.filter((entry) => {
    const url = typeof entry === 'string' ? entry : entry.url;
    if (seen.has(url)) return false;
    seen.add(url);
    return true;
  });
}

export async function runQueue(jobs, options = {}) {
  jobs = dedupeJobs(jobs);
  const output = resolve(expandHomePath(options.output || 'trackcli-downloads'));
  await mkdir(output, { recursive: true });
  const concurrency = normalizeConcurrency(options.concurrency);
  const isConcurrent = jobs.length > 1;
  const results = new Array(jobs.length);
  let currentIndex = 0;
  let active = 0;
  let completed = 0;
  let skippedCount = 0;
  let failedCount = 0;

  const statusSpinner = isConcurrent ? createSpinner(`Downloading 0/${jobs.length}…`) : null;
  const updateStatus = () => {
    if (!statusSpinner) return;
    const parts = [
      `Downloading ${active} active`,
      `${completed}/${jobs.length} done`,
    ];
    if (skippedCount > 0) parts.push(`${skippedCount} skipped`);
    if (failedCount > 0) parts.push(`${failedCount} failed`);
    statusSpinner.update(parts.join(' · '));
  };

  const logLine = (message, isError = false) => {
    if (statusSpinner) statusSpinner.log(message, isError);
    else if (isError) console.error(message);
    else console.log(message);
  };

  const runJob = async (entry, index) => {
    const job = typeof entry === 'string' ? { url: entry } : entry;
    const label = `[${index + 1}/${jobs.length}]`;
    const jobOptions = { ...options, output, metadata: job.metadata, isConcurrent };
    active++;
    updateStatus();
    try {
      const result = await downloadOne(job.url, jobOptions, label);
      results[index] = { ...result, ok: true };
      active--;
      completed++;
      if (result.skipped) skippedCount++;
      updateStatus();
      const skipNotice = result.skipped ? ` ${color.dim('(already exists)')}` : '';
      logLine(mark('success', `${color.bold(label)} ${result.title || job.url}${skipNotice}`));
    } catch (error) {
      results[index] = { url: job.url, title: job.metadata?.title || (typeof entry === 'string' ? entry : job.url), ok: false, error: error.message };
      active--;
      completed++;
      failedCount++;
      updateStatus();
      logLine(mark('error', `${color.bold(label)} ${error.message}`), true);
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, async (_, workerIndex) => {
    if (workerIndex > 0 && isConcurrent) {
      await sleep(workerIndex * 300);
    }
    while (currentIndex < jobs.length) {
      const index = currentIndex++;
      await runJob(jobs[index], index);
    }
  });

  try {
    await Promise.all(workers);
  } finally {
    statusSpinner?.stop();
  }
  return results;
}

export async function runBatchPipeline(entries, options = {}) {
  const output = resolve(expandHomePath(options.output || 'trackcli-downloads'));
  await mkdir(output, { recursive: true });

  const sanitizedEntries = entries.map((entry) => {
    if (typeof entry !== 'string') return entry;
    return isWebUrl(entry) ? sanitizeMediaUrl(entry, options) : sanitizeSearchQuery(entry);
  });

  const searchConcurrency = Math.max(1, Math.min(normalizeConcurrency(options.concurrency), 3));
  const downloadConcurrency = normalizeConcurrency(options.concurrency);
  const isConcurrent = sanitizedEntries.length > 1;

  const readyJobs = [];
  const queuedUrls = new Set();
  const results = [];
  let resolutionDone = false;
  let resolutionError = null;

  const waiters = [];
  const waitForJobOrDone = () => new Promise((res) => waiters.push(res));
  const signalUpdate = () => {
    while (waiters.length > 0) {
      const fn = waiters.shift();
      fn();
    }
  };

  let downloadIndex = 0;
  let activeDownloads = 0;
  let resolvedEntries = 0;
  let discoveredJobs = 0;
  let completedDownloads = 0;
  let skippedDownloads = 0;
  let failedDownloads = 0;

  const statusSpinner = createSpinner(`Resolving 0/${sanitizedEntries.length}…`);
  const updateStatus = () => {
    const parts = [];
    if (!resolutionDone) {
      parts.push(`Resolving ${resolvedEntries}/${sanitizedEntries.length}`);
    }
    if (resolutionDone || activeDownloads > 0 || completedDownloads > 0 || discoveredJobs > 0) {
      parts.push(`Downloading ${activeDownloads} active`);
      const totalStr = resolutionDone ? `${completedDownloads}/${discoveredJobs}` : `${completedDownloads}/${discoveredJobs}+`;
      parts.push(`${totalStr} done`);
    }
    if (skippedDownloads > 0) parts.push(`${skippedDownloads} skipped`);
    if (failedDownloads > 0) parts.push(`${failedDownloads} failed`);
    statusSpinner.update(parts.join(' · ') || 'Working…');
  };

  let entryIndex = 0;
  const resolveWorker = async () => {
    while (entryIndex < sanitizedEntries.length) {
      const idx = entryIndex++;
      const entry = sanitizedEntries[idx];
      try {
        let jobList = [];
        if (isStreamingUrl(entry)) {
          const meta = await resolveStreamingMetadata(entry);
          if ((meta?.isAlbum || meta?.isPlaylist) && meta.tracks?.length) {
            await mapConcurrent(meta.tracks, searchConcurrency, async (tr) => {
              const trackMetadata = meta.isPlaylist
                ? {
                    ...tr,
                    isPlaylistTrack: true,
                    playlistName: meta.title || tr.playlistName,
                  }
                : {
                    ...tr,
                    isAlbumTrack: true,
                    album: meta.title || tr.album,
                    albumArtist: meta.artist || tr.albumArtist || tr.artist,
                  };
              let job = null;
              try {
                const song = await findBestAudioSong(tr.query, tr.durationSeconds || 0, tr.artist);
                job = {
                  url: song.url,
                  metadata: trackMetadata,
                  display: `${tr.title} · ${tr.artist || song.uploader} [${meta.service} - ${meta.title}]`,
                };
              } catch {
                job = {
                  url: `ytsearch1:${tr.query} audio`,
                  metadata: trackMetadata,
                  display: `${tr.title} (direct search) [${meta.title}]`,
                };
              }

              if (job && !queuedUrls.has(job.url)) {
                queuedUrls.add(job.url);
                readyJobs.push(job);
                discoveredJobs++;
                updateStatus();
                signalUpdate();
              }
            });
            continue;
          } else if (meta && meta.query) {
            try {
              const song = await findBestAudioSong(meta.query, meta.durationSeconds || 0, meta.artist);
              jobList = [{
                url: song.url,
                metadata: meta,
                display: `${meta.title} · ${meta.artist || song.uploader} [${meta.service}]`,
              }];
            } catch {
              jobList = [{
                url: `ytsearch1:${meta.query} audio`,
                metadata: meta,
                display: `${meta.title} (direct search)`,
              }];
            }
          } else {
            results.push({
              url: entry,
              display: entry,
              ok: false,
              error: 'Could not extract metadata from streaming link.',
            });
            failedDownloads++;
            continue;
          }
        } else if (isWebUrl(entry)) {
          jobList = [{ url: entry, display: entry }];
        } else {
          try {
            const song = await findBestAudioSong(entry);
            jobList = [{
              url: song.url,
              display: `${song.title} · ${song.uploader}`,
            }];
          } catch {
            jobList = [{
              url: `ytsearch1:${entry} audio`,
              display: `${entry} (direct search)`,
            }];
          }
        }

        for (const j of dedupeJobs(jobList)) {
          if (queuedUrls.has(j.url)) continue;
          queuedUrls.add(j.url);
          readyJobs.push(j);
          discoveredJobs++;
        }
        signalUpdate();
      } catch (err) {
        results.push({
          url: entry,
          display: entry,
          ok: false,
          error: `Error processing entry: ${err.message}`,
        });
        failedDownloads++;
      } finally {
        resolvedEntries++;
        updateStatus();
      }
    }
  };

  const resolveWorkers = Array.from(
    { length: Math.min(searchConcurrency, sanitizedEntries.length) },
    () => resolveWorker()
  );

  Promise.all(resolveWorkers).then(() => {
    resolutionDone = true;
    updateStatus();
    signalUpdate();
  }).catch((err) => {
    resolutionError = err;
    resolutionDone = true;
    updateStatus();
    signalUpdate();
  });

  const downloadWorker = async (workerIndex) => {
    if (workerIndex > 0 && isConcurrent) {
      await sleep(workerIndex * 300);
    }
    while (true) {
      let job = null;
      let jobPos = 0;
      if (readyJobs.length > 0) {
        job = readyJobs.shift();
        downloadIndex++;
        jobPos = downloadIndex;
      } else if (resolutionDone) {
        break;
      } else {
        await waitForJobOrDone();
        continue;
      }

      if (!job) continue;

      const label = `[#${jobPos}]`;
      const jobIsConcurrent = isConcurrent || readyJobs.length > 0 || activeDownloads > 0;
      const jobOptions = { ...options, output, metadata: job.metadata, isConcurrent: jobIsConcurrent };
      activeDownloads++;
      updateStatus();
      try {
        const result = await downloadOne(job.url, jobOptions, label);
        results.push({ ...result, display: job.display, ok: true, jobIndex: jobPos - 1 });
        activeDownloads--;
        completedDownloads++;
        if (result.skipped) skippedDownloads++;
        updateStatus();
        const skipNotice = result.skipped ? ` ${color.dim('(already exists)')}` : '';
        statusSpinner.log(mark('success', `${color.bold(label)} ${result.title || job.url}${skipNotice}`));
      } catch (error) {
        results.push({ url: job.url, display: job.display, ok: false, error: error.message, jobIndex: jobPos - 1 });
        activeDownloads--;
        completedDownloads++;
        failedDownloads++;
        updateStatus();
        statusSpinner.log(mark('error', `${color.bold(label)} ${error.message}`), true);
      }
    }
  };

  const downloadWorkers = Array.from(
    { length: downloadConcurrency },
    (_, idx) => downloadWorker(idx)
  );

  try {
    await Promise.all([...resolveWorkers, ...downloadWorkers]);
  } finally {
    statusSpinner.stop();
  }
  if (resolutionError) throw resolutionError;

  return results;
}
