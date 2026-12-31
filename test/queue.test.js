import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { downloadOne, escapeRegex, extractMetaTags, fileExistsAndNotEmpty, findBestAudioSong, formatYtDlpError, isStreamingUrl, isWebUrl, mapConcurrent, MAX_CACHE_ENTRIES, parseDurationToSeconds, readQueue, resetMetadataCache, resetSearchCache, resolveBatchEntries, resolveStreamingMetadata, runBatchPipeline, runQueue, scoreAudioCandidate, searchSongs, setBoundedCache } from '../src/download.js';
import { inspectRequirements, resetRequirementsCache } from '../src/requirements.js';

if (process.platform === 'win32') {
  process.env.TRACKCLI_TEST_SHELL = '1';
}

async function createFakeYtDlp(directory, outputLines) {
  const scriptPath = join(directory, 'fake-yt-dlp.mjs');
  const code = `import { appendFile } from 'node:fs/promises';\nconst lines = ${JSON.stringify(outputLines)};\nif (process.env.TRACKCLI_CAPTURE_ARGS) await appendFile(process.env.TRACKCLI_CAPTURE_ARGS, JSON.stringify(process.argv.slice(2)) + '\\n');\nfor (const line of lines) console.log(line);\n`;
  await writeFile(scriptPath, code);

  // Unix executable
  const binPath = join(directory, 'yt-dlp');
  await writeFile(binPath, `#!/bin/sh\n"${process.execPath}" "${scriptPath}" "$@"\n`);
  await chmod(binPath, 0o755).catch(() => {});

  // Windows executables (.cmd and .bat)
  const cmdPath = join(directory, 'yt-dlp.cmd');
  await writeFile(cmdPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`);
  const batPath = join(directory, 'yt-dlp.bat');
  await writeFile(batPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`);
}

test('lee enlaces y omite comentarios y líneas vacías', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  const filename = join(directory, 'lista.txt');
  await writeFile(filename, '# favoritos\n\nhttps://one.example\n  https://two.example  \n');
  assert.deepEqual(await readQueue(filename), ['https://one.example', 'https://two.example']);
});

test('rechaza listas sin enlaces', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  const filename = join(directory, 'vacia.txt');
  await writeFile(filename, '# nada\n\n');
  await assert.rejects(readQueue(filename), /contains no links/);
});

test('ejecuta yt-dlp, interpreta el progreso y crea el destino', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  await createFakeYtDlp(directory, [
    '[download] Destination: Canción de prueba.webm',
    '[download]  50.0% of 1.00MiB at 1.00MiB/s',
    '[download] 100.0% of 1.00MiB at 1.00MiB/s',
  ]);
  const originalPath = process.env.PATH;
  process.env.PATH = `${directory}${delimiter}${originalPath}`;
  const output = join(directory, 'audio');
  try {
    const result = await downloadOne('https://example.com/permitted', {
      format: 'mp3', quality: '0', output, single: true,
    }, '1/1');
    assert.equal(result.title, 'Canción de prueba.webm');
    assert.ok((await stat(output)).isDirectory());
  } finally {
    process.env.PATH = originalPath;
  }
});

test('downloadOne detecta archivos ya descargados case-insensitively y procesa líneas en modo concurrente', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  await createFakeYtDlp(directory, [
    '[download] Destination: Existente.webm',
    '[download]  25.0% of 2.00MiB at 1.50MiB/s',
    '[download] Existente.webm Has Already Been Downloaded',
    '[download] 100.0% of 2.00MiB at 1.50MiB/s',
  ]);
  const originalPath = process.env.PATH;
  process.env.PATH = `${directory}${delimiter}${originalPath}`;
  const output = join(directory, 'audio');
  try {
    const result = await downloadOne('https://example.com/already-downloaded', {
      format: 'mp3', output, single: true, isConcurrent: true,
    }, '1/1');
    assert.equal(result.skipped, true);
    assert.equal(result.title, 'Existente.webm');
  } finally {
    process.env.PATH = originalPath;
  }
});

test('evalúa y penaliza videoclips frente a versiones oficiales de audio', () => {
  const videoClip = { title: 'Daft Punk - Get Lucky (Official Video)', uploader: 'Daft Punk', duration: '4:08' };
  const officialAudio = { title: 'Daft Punk - Get Lucky (Official Audio)', uploader: 'Daft Punk', duration: '4:09' };
  const topicTrack = { title: 'Get Lucky', uploader: 'Daft Punk - Topic', duration: '4:09' };
  const slowedReverb = { title: 'Get Lucky (Slowed + Reverb)', uploader: 'Music Fan', duration: '6:30' };

  const scoreVideo = scoreAudioCandidate(videoClip, 'Daft Punk Get Lucky');
  const scoreAudio = scoreAudioCandidate(officialAudio, 'Daft Punk Get Lucky');
  const scoreTopic = scoreAudioCandidate(topicTrack, 'Daft Punk Get Lucky');
  const scoreSlowed = scoreAudioCandidate(slowedReverb, 'Daft Punk Get Lucky');

  assert.ok(scoreTopic > scoreAudio, 'Topic/Art track oficial debe tener mayor puntuación que Official Audio genérico');
  assert.ok(scoreAudio > scoreVideo, 'Official Audio debe tener mayor puntuación que Official Video');
  assert.ok(scoreTopic > scoreVideo, 'Topic/Art track debe tener mayor puntuación que Official Video');
  assert.ok(scoreAudio > scoreSlowed, 'Official Audio debe tener mayor puntuación que Slowed+Reverb');
});

test('prioriza fuente oficial de YouTube Music (Topic) con duración coincidente sobre subidas de terceros', () => {
  const targetSeconds = 249; // 4:09 en Spotify
  const officialTopic = { title: 'Get Lucky', uploader: 'Daft Punk - Topic', duration: '4:09' };
  const thirdPartyAudio = { title: 'Daft Punk - Get Lucky (Official Audio)', uploader: 'Random Channel', duration: '4:12' };
  const officialVideo = { title: 'Daft Punk - Get Lucky (Official Video)', uploader: 'Daft Punk', duration: '4:08' };

  const scoreTopic = scoreAudioCandidate(officialTopic, 'Daft Punk Get Lucky', targetSeconds);
  const scoreThirdParty = scoreAudioCandidate(thirdPartyAudio, 'Daft Punk Get Lucky', targetSeconds);
  const scoreVideo = scoreAudioCandidate(officialVideo, 'Daft Punk Get Lucky', targetSeconds);

  assert.ok(scoreTopic > scoreThirdParty, 'Art Track oficial con duración exacta debe superar a re-subidas de terceros');
  assert.ok(scoreTopic > scoreVideo, 'Art Track oficial debe superar al videoclip del canal oficial');
});

test('parseDurationToSeconds interpreta formatos ISO 8601, marcas de tiempo y segundos', () => {
  assert.equal(parseDurationToSeconds('PT3M33S'), 213);
  assert.equal(parseDurationToSeconds('PT4M'), 240);
  assert.equal(parseDurationToSeconds('PT1H2M30S'), 3750);
  assert.equal(parseDurationToSeconds('3:33'), 213);
  assert.equal(parseDurationToSeconds('1:02:30'), 3750);
  assert.equal(parseDurationToSeconds(213), 213);
  assert.equal(parseDurationToSeconds('213000'), 213);
  assert.equal(parseDurationToSeconds(null), 0);
});

test('scoreAudioCandidate aplica verificación cruzada de duración con Spotify/Apple (3A)', () => {
  const exactDurationSong = { title: 'Never Gonna Give You Up', uploader: 'Rick Astley - Topic', duration: '3:33' }; // 213s
  const slightlyDifferentSong = { title: 'Never Gonna Give You Up', uploader: 'Rick Astley', duration: '3:37' }; // 217s (diff = 4s)
  const longVideoDialogueSong = { title: 'Never Gonna Give You Up', uploader: 'Rick Astley', duration: '4:20' }; // 260s (diff = 47s)

  const targetSeconds = 213; // Duración de Spotify/Apple
  const scoreExact = scoreAudioCandidate(exactDurationSong, 'Never Gonna Give You Up', targetSeconds);
  const scoreSlight = scoreAudioCandidate(slightlyDifferentSong, 'Never Gonna Give You Up', targetSeconds);
  const scoreLong = scoreAudioCandidate(longVideoDialogueSong, 'Never Gonna Give You Up', targetSeconds);

  assert.ok(scoreExact > scoreSlight, 'Coincidencia exacta (±3s) debe superar a diferencias moderadas');
  assert.ok(scoreSlight > scoreLong, 'Diferencias moderadas deben superar a discrepancias largas (>30s)');
});

test('scoreAudioCandidate penaliza remixes y clean edits no solicitados (3B y 3C)', () => {
  const originalSong = { title: 'Blinding Lights', uploader: 'The Weeknd - Topic', duration: '3:20' };
  const remixSong = { title: 'Blinding Lights (Major Lazer Remix)', uploader: 'The Weeknd', duration: '3:20' };
  const cleanSong = { title: 'Blinding Lights (Clean Version)', uploader: 'The Weeknd', duration: '3:20' };

  // Consulta estándar sin pedir remix ni clean
  const scoreOriginal = scoreAudioCandidate(originalSong, 'The Weeknd Blinding Lights');
  const scoreRemix = scoreAudioCandidate(remixSong, 'The Weeknd Blinding Lights');
  const scoreClean = scoreAudioCandidate(cleanSong, 'The Weeknd Blinding Lights');

  assert.ok(scoreOriginal > scoreRemix, 'La versión original debe ganar a remixes no solicitados');
  assert.ok(scoreOriginal > scoreClean, 'La versión original debe ganar a versiones censuradas/clean');

  // Si el usuario pide explícitamente el remix
  const scoreRequestedRemix = scoreAudioCandidate(remixSong, 'The Weeknd Blinding Lights Remix');
  assert.ok(scoreRequestedRemix > scoreRemix, 'Si el remix es solicitado no debe recibir penalización');
});

test('busca canciones y prioriza automáticamente la versión puramente de audio sobre videoclips', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  await createFakeYtDlp(directory, [
    'vid001\tCanción (Official Video)\tArtista\t4:15\tArtista',
    'vid002\tCanción (Official Audio)\tArtista\t3:30\tArtista',
  ]);
  const originalPath = process.env.PATH;
  process.env.PATH = `${directory}${delimiter}${originalPath}`;
  try {
    const best = await findBestAudioSong('Canción Artista');
    assert.equal(best.id, 'vid002');
    assert.equal(best.title, 'Canción (Official Audio)');
  } finally {
    process.env.PATH = originalPath;
  }
});

test('distingue URLs de consultas de texto y detecta servicios de streaming (tracks y álbumes)', () => {
  assert.equal(isWebUrl('https://www.youtube.com/watch?v=abc'), true);
  assert.equal(isWebUrl('Somebody That I Used to Know'), false);
  assert.equal(isStreamingUrl('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT'), true);
  assert.equal(isStreamingUrl('https://open.spotify.com/intl-es/track/4cOdK2wGLETKBW3PvgPWqT'), true);
  assert.equal(isStreamingUrl('https://open.spotify.com/album/2noRn2Aes5aoNVsU6iWThc'), true);
  assert.equal(isStreamingUrl('https://music.apple.com/us/album/never-gonna-give-you-up/1558533900?i=1558534271'), true);
  assert.equal(isStreamingUrl('https://music.apple.com/us/album/never-gonna-give-you-up/1558533900'), true);
  assert.equal(isStreamingUrl('https://www.youtube.com/watch?v=abc'), false);
});

test('lee metadatos de Spotify combinando JSON-LD y og:description para artista y álbum', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response([
    '<script type="application/ld+json">{"@type":["CreativeWork","MusicRecording"],"name":"Never Gonna Give You Up","duration":"PT3M33S","datePublished":"1987-11-12"}</script>',
    '<meta content="Never Gonna Give You Up" property="og:title">',
    '<meta property="og:description" content="Listen to Never Gonna Give You Up on Spotify. Rick Astley · Whenever You Need Somebody · Song · 1987">',
  ].join(''), { status: 200 });
  try {
    const meta = await resolveStreamingMetadata('https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT');
    assert.deepEqual(meta, {
      service: 'Spotify', title: 'Never Gonna Give You Up', artist: 'Rick Astley', album: 'Whenever You Need Somebody', albumArtist: 'Rick Astley', year: '1987', track: '', genre: '', durationSeconds: 213, query: 'Rick Astley Never Gonna Give You Up',
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('expande un álbum completo de Spotify desde JSON-LD (4A)', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response([
    '<script type="application/ld+json">',
    JSON.stringify({
      '@type': 'MusicAlbum',
      name: 'Discovery',
      byArtist: [{ name: 'Daft Punk' }],
      datePublished: '2001-03-12',
      genre: ['Electronic'],
      track: [
        { '@type': 'MusicRecording', name: 'One More Time', duration: 'PT5M20S', position: 1 },
        { '@type': 'MusicRecording', name: 'Aerodynamic', duration: 'PT3M27S', position: 2 },
      ],
    }),
    '</script>',
  ].join(''), { status: 200 });
  try {
    const meta = await resolveStreamingMetadata('https://open.spotify.com/album/2noRn2Aes5aoNVsU6iWThc');
    assert.equal(meta.isAlbum, true);
    assert.equal(meta.title, 'Discovery');
    assert.equal(meta.artist, 'Daft Punk');
    assert.equal(meta.tracks.length, 2);
    assert.equal(meta.tracks[0].title, 'One More Time');
    assert.equal(meta.tracks[0].track, '1/2');
    assert.equal(meta.tracks[0].durationSeconds, 320);
    assert.equal(meta.tracks[1].title, 'Aerodynamic');
    assert.equal(meta.tracks[1].track, '2/2');
    assert.equal(meta.tracks[1].durationSeconds, 207);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('usa la API de iTunes para obtener metadatos y tags ID3 completos de Apple Music (4B)', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('itunes.apple.com/lookup')) {
      return new Response(JSON.stringify({
        resultCount: 1,
        results: [{
          wrapperType: 'track', trackName: 'Blinding Lights', artistName: 'The Weeknd', collectionName: 'After Hours', releaseDate: '2019-11-29T08:00:00Z', trackTimeMillis: 200040, trackNumber: 9, trackCount: 14, primaryGenreName: 'R&B/Soul',
        }],
      }), { status: 200 });
    }
    return new Response('', { status: 404 });
  };
  try {
    const meta = await resolveStreamingMetadata('https://music.apple.com/us/album/after-hours/1499378108?i=1499378607');
    assert.deepEqual(meta, {
      service: 'Apple Music', title: 'Blinding Lights', artist: 'The Weeknd', album: 'After Hours', albumArtist: 'The Weeknd', year: '2019', track: '9/14', disc: '', genre: 'R&B/Soul', durationSeconds: 200, query: 'The Weeknd Blinding Lights',
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('expande un álbum completo de Apple Music mediante la API de iTunes (4A)', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('itunes.apple.com/lookup') && String(url).includes('entity=song')) {
      return new Response(JSON.stringify({
        resultCount: 3,
        results: [
          { wrapperType: 'collection', collectionName: 'After Hours', artistName: 'The Weeknd', releaseDate: '2020-03-20T07:00:00Z', primaryGenreName: 'R&B/Soul' },
          { wrapperType: 'track', trackName: 'Alone Again', artistName: 'The Weeknd', collectionName: 'After Hours', trackNumber: 1, trackCount: 2, trackTimeMillis: 250000 },
          { wrapperType: 'track', trackName: 'Too Late', artistName: 'The Weeknd', collectionName: 'After Hours', trackNumber: 2, trackCount: 2, trackTimeMillis: 239000 },
        ],
      }), { status: 200 });
    }
    return new Response('', { status: 404 });
  };
  try {
    const meta = await resolveStreamingMetadata('https://music.apple.com/us/album/after-hours/1499378108');
    assert.equal(meta.isAlbum, true);
    assert.equal(meta.title, 'After Hours');
    assert.equal(meta.artist, 'The Weeknd');
    assert.equal(meta.tracks.length, 2);
    assert.equal(meta.tracks[0].title, 'Alone Again');
    assert.equal(meta.tracks[0].track, '1/2');
    assert.equal(meta.tracks[1].title, 'Too Late');
    assert.equal(meta.tracks[1].track, '2/2');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('recurre al slug de URL para Apple Music si la API y la web no están disponibles', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('', { status: 404 });
  try {
    const meta = await resolveStreamingMetadata('https://music.apple.com/us/album/monaco/1711256529?i=1711256747');
    assert.deepEqual(meta, {
      service: 'Apple Music', title: 'Monaco', artist: '', album: '', albumArtist: '', year: '', track: '', genre: '', durationSeconds: 0, query: 'Monaco',
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('mantiene metadatos independientes para cada trabajo de una cola', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  const captureFile = join(directory, 'args.jsonl');
  await createFakeYtDlp(directory, ['[download] Destination: pista.webm']);
  const originalPath = process.env.PATH;
  const originalCaptureFile = process.env.TRACKCLI_CAPTURE_ARGS;
  process.env.PATH = `${directory}${delimiter}${originalPath}`;
  process.env.TRACKCLI_CAPTURE_ARGS = captureFile;
  const options = { format: 'mp3', quality: '0', output: join(directory, 'audio'), single: true };
  try {
    const results = await runQueue([
      { url: 'https://example.com/one', metadata: { title: 'Primera', artist: 'A' } },
      { url: 'https://example.com/two', metadata: { title: 'Segunda', artist: 'B' } },
    ], options);
    const invocations = (await readFile(captureFile, 'utf8')).trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    assert.equal(results.every((result) => result.ok), true);
    const invOne = invocations.find((inv) => inv.includes('https://example.com/one'));
    const invTwo = invocations.find((inv) => inv.includes('https://example.com/two'));
    assert.ok(invOne, 'Se esperaba la invocación para https://example.com/one');
    assert.ok(invTwo, 'Se esperaba la invocación para https://example.com/two');
    assert.match(invOne.join(' '), /title="?Primera"?/);
    assert.doesNotMatch(invOne.join(' '), /title="?Segunda"?/);
    assert.match(invTwo.join(' '), /title="?Segunda"?/);
    assert.doesNotMatch(invTwo.join(' '), /title="?Primera"?/);
    assert.equal(options.metadata, undefined);
  } finally {
    process.env.PATH = originalPath;
    if (originalCaptureFile === undefined) delete process.env.TRACKCLI_CAPTURE_ARGS;
    else process.env.TRACKCLI_CAPTURE_ARGS = originalCaptureFile;
  }
});

test('mapConcurrent procesa elementos en paralelo respetando el límite y orden de salida', async () => {
  const items = [10, 20, 30, 40, 50];
  let active = 0;
  let maxActive = 0;

  const results = await mapConcurrent(items, 2, async (item) => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 15));
    active--;
    return item * 2;
  });

  assert.deepEqual(results, [20, 40, 60, 80, 100]);
  assert.ok(maxActive <= 2, `Se esperaba máximo 2 tareas concurrentes, pero hubo ${maxActive}`);
});

test('fileExistsAndNotEmpty detecta archivos existentes y vacíos correctamente', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  const validFile = join(directory, 'cancion.mp3');
  const emptyFile = join(directory, 'vacio.mp3');
  const missingFile = join(directory, 'inexistente.mp3');

  await writeFile(validFile, 'audio content');
  await writeFile(emptyFile, '');

  assert.equal(await fileExistsAndNotEmpty(validFile), true);
  assert.equal(await fileExistsAndNotEmpty(emptyFile), false);
  assert.equal(await fileExistsAndNotEmpty(missingFile), false);
});

test('inspectRequirements memoiza el chequeo de binarios evitando ejecuciones redundantes', async () => {
  resetRequirementsCache();
  const first = await inspectRequirements();
  const second = await inspectRequirements();
  assert.strictEqual(first, second);
});

test('resolveStreamingMetadata memoiza peticiones para evitar trabajo repetido', async () => {
  resetMetadataCache();
  let fetchCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCount++;
    return new Response([
      '<script type="application/ld+json">{"@type":"MusicRecording","name":"Memo Song","duration":"PT3M"}</script>',
      '<meta content="Memo Song" property="og:title">',
      '<meta property="og:description" content="Listen to Memo Song on Spotify. Artist · Album · Song · 2024">',
    ].join(''), { status: 200 });
  };
  try {
    const url = 'https://open.spotify.com/track/memo123456';
    const [res1, res2] = await Promise.all([
      resolveStreamingMetadata(url),
      resolveStreamingMetadata(url),
    ]);
    assert.deepEqual(res1, res2);
    assert.equal(fetchCount, 1, 'Solo debe haber 1 petición fetch para llamadas concurrentes con la misma URL');
  } finally {
    globalThis.fetch = originalFetch;
    resetMetadataCache();
  }
});

test('searchSongs memoiza búsquedas idénticas evitando spawn duplicado de yt-dlp', async () => {
  resetSearchCache();
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  const captureFile = join(directory, 'search-invocations.txt');
  await createFakeYtDlp(directory, [
    'vid001\tMemo Search Song\tArtist\t3:00\tArtist',
  ]);
  const originalPath = process.env.PATH;
  const originalCapture = process.env.TRACKCLI_CAPTURE_ARGS;
  process.env.PATH = `${directory}${delimiter}${originalPath}`;
  process.env.TRACKCLI_CAPTURE_ARGS = captureFile;

  try {
    const [results1, results2] = await Promise.all([
      searchSongs('Artist Memo Search Song', 5),
      searchSongs('Artist Memo Search Song', 5),
    ]);
    assert.deepEqual(results1, results2);
    const invocations = (await readFile(captureFile, 'utf8')).trim().split(/\r?\n/).filter(Boolean);
    assert.equal(invocations.length, 1, 'Solo debe haber 1 invocación a yt-dlp para búsquedas concurrentes idénticas');
  } finally {
    process.env.PATH = originalPath;
    if (originalCapture === undefined) delete process.env.TRACKCLI_CAPTURE_ARGS;
    else process.env.TRACKCLI_CAPTURE_ARGS = originalCapture;
    resetSearchCache();
  }
});


test('runBatchPipeline procesa entradas en flujo continuo (pipeline productor-consumidor)', async () => {
  resetSearchCache();
  resetMetadataCache();
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  await createFakeYtDlp(directory, [
    '[download] Destination: track.webm',
    'vid100\tTrack One\tArtist One\t3:00\tArtist One',
    'vid200\tTrack Two\tArtist Two\t3:00\tArtist Two',
  ]);
  const originalPath = process.env.PATH;
  process.env.PATH = `${directory}${delimiter}${originalPath}`;
  const output = join(directory, 'output-pipeline');

  try {
    const entries = ['https://example.com/one.mp3', 'https://example.com/two.mp3'];
    const results = await runBatchPipeline(entries, {
      format: 'mp3',
      quality: '0',
      output,
      concurrency: 2,
      overwrite: true,
    });

    assert.equal(results.length, 2);
    assert.ok(results.every((r) => r.ok));
    assert.ok((await stat(output)).isDirectory());
  } finally {
    process.env.PATH = originalPath;
  }
});

test('runBatchPipeline reporta transparentemente fallas de resolución en lugar de ignorarlas', async () => {
  resetSearchCache();
  resetMetadataCache();
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  const output = join(directory, 'output-pipeline-err');

  const entries = ['https://open.spotify.com/track/invalid-track-not-exist'];
  const results = await runBatchPipeline(entries, {
    format: 'mp3',
    output,
    concurrency: 1,
  });

  assert.equal(results.length, 1);
  assert.equal(results[0].ok, false);
  assert.ok(results[0].error.includes('Could not extract metadata') || results[0].error.includes('No se pudieron extraer metadatos') || results[0].error.includes('Error'));
});


test('no cachea fallos de metadatos: reintenta tras un error de red transitorio', async () => {
  const originalFetch = globalThis.fetch;
  resetMetadataCache();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) throw new Error('network down');
    return new Response([
      '<meta content="Song Title" property="og:title">',
      '<meta property="og:description" content="Listen to Song Title on Spotify. Some Artist · Song · 2020">',
    ].join(''), { status: 200 });
  };
  try {
    const url = 'https://open.spotify.com/track/retryTrack123';
    assert.equal(await resolveStreamingMetadata(url), null);
    const meta = await resolveStreamingMetadata(url);
    assert.equal(meta?.title, 'Song Title');
    assert.equal(meta?.artist, 'Some Artist');
  } finally {
    globalThis.fetch = originalFetch;
    resetMetadataCache();
  }
});

test('runQueue y runBatchPipeline no descargan dos veces la misma URL', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  const captureFile = join(directory, 'args.jsonl');
  await createFakeYtDlp(directory, ['[download] Destination: pista.webm']);
  const originalPath = process.env.PATH;
  const originalCaptureFile = process.env.TRACKCLI_CAPTURE_ARGS;
  process.env.PATH = `${directory}${delimiter}${originalPath}`;
  process.env.TRACKCLI_CAPTURE_ARGS = captureFile;
  const options = { format: 'mp3', output: join(directory, 'audio'), concurrency: 3, overwrite: true };
  const countCalls = async () => (await readFile(captureFile, 'utf8')).trim().split(/\r?\n/).filter(Boolean)
    .map((line) => JSON.parse(line)).filter((inv) => inv.includes('https://example.com/dup.mp3')).length;
  try {
    const queued = await runQueue(['https://example.com/dup.mp3', 'https://example.com/dup.mp3'], options);
    assert.equal(queued.length, 1);
    assert.equal(await countCalls(), 1);

    await writeFile(captureFile, '');
    const piped = await runBatchPipeline(['https://example.com/dup.mp3', 'https://example.com/dup.mp3'], options);
    assert.equal(piped.length, 1);
    assert.equal(await countCalls(), 1);
  } finally {
    process.env.PATH = originalPath;
    if (originalCaptureFile === undefined) delete process.env.TRACKCLI_CAPTURE_ARGS;
    else process.env.TRACKCLI_CAPTURE_ARGS = originalCaptureFile;
  }
});

test('scoreAudioCandidate compara palabras completas en la consulta y en los nombres de canal', () => {
  const slowed = { title: 'Alison (Slowed + Reverb)', uploader: 'Music Fan', duration: '4:00' };
  // "Slowdive" contiene "slow" pero no pide una versión ralentizada
  assert.ok(
    scoreAudioCandidate(slowed, 'Slowdive Alison') < scoreAudioCandidate(slowed, 'Slowdive Alison slowed'),
    'Slowdive no debe contar como petición de una versión slowed',
  );

  const base = { title: 'Alison', duration: '4:00' };
  const plain = scoreAudioCandidate({ ...base, uploader: 'Random Music' }, 'Slowdive Alison');
  assert.equal(scoreAudioCandidate({ ...base, uploader: 'Topical Music' }, 'Slowdive Alison'), plain);
  assert.equal(scoreAudioCandidate({ ...base, uploader: 'Unofficial Fan' }, 'Slowdive Alison'), plain);
  assert.ok(scoreAudioCandidate({ ...base, uploader: 'Slowdive Official' }, 'Slowdive Alison') > plain);
});

test('scoreAudioCandidate usa el artista explícito para reconocer el canal oficial sin guion en la consulta', () => {
  const song = { title: 'Get Lucky', uploader: 'Daft Punk', channel: 'Daft Punk', duration: '4:09' };
  const query = 'Daft Punk Get Lucky';
  assert.ok(scoreAudioCandidate(song, query, 249, 'Daft Punk') > scoreAudioCandidate(song, query, 249));
});

test('escapeRegex escapa todos los metacaracteres de regex y previene falsas coincidencias', () => {
  const raw = '.*+?^${}()|[]\\';
  const escaped = escapeRegex(raw);
  assert.equal(escaped, '\\.\\*\\+\\?\\^\\$\\{\\}\\(\\)\\|\\[\\]\\\\');

  // Comprueba que los metacaracteres no sean interpretados como operadores de regex
  const regex = new RegExp(`^${escapeRegex('Canción [En Vivo] (1 + 1)?')}$`);
  assert.ok(regex.test('Canción [En Vivo] (1 + 1)?'));
  assert.equal(regex.test('Canción E 1'), false);
});

test('scoreAudioCandidate reconoce frases de varias palabras con qHas (ej. "en vivo") sin penalizar', () => {
  const song = { title: 'De Música Ligera (En Vivo)', uploader: 'Soda Stereo', duration: '3:30' };
  // Sin "en vivo" en la consulta, la pista recibe penalización
  const scoreSinEnVivo = scoreAudioCandidate(song, 'Soda Stereo De Musica Ligera');
  // Con "en vivo" explícito en la consulta, la penalización se evita
  const scoreConEnVivo = scoreAudioCandidate(song, 'Soda Stereo De Musica Ligera en vivo');
  assert.ok(scoreConEnVivo > scoreSinEnVivo, 'qHas("en vivo") debe evitar la penalización por versión en vivo');
});

test('extractMetaTags extrae todas las etiquetas meta en una sola pasada y decodifica entidades HTML', () => {
  const html = `
    <!DOCTYPE html><html><head>
      <meta property="og:title" content="Rock &amp; Roll &#39;Special&#39;">
      <meta property="og:description" content="Artist &quot;Legend&quot; · Album · 2024">
      <meta name="twitter:title" content="Fallback Title">
      <meta name="twitter:description" content="Fallback Description">
    </head></html>
  `;
  const meta = extractMetaTags(html);
  assert.equal(meta.get('og:title'), "Rock & Roll 'Special'");
  assert.equal(meta.get('og:description'), 'Artist "Legend" · Album · 2024');
  assert.equal(meta.get('twitter:title'), 'Fallback Title');
  assert.equal(meta.get('twitter:description'), 'Fallback Description');
});

test('extractMetaTags respeta la precedencia del primer tag y maneja múltiples atributos', () => {
  const html = `
    <meta property="og:title" content="Primer Título">
    <meta property="og:title" content="Segundo Título Ignorado">
    <meta property="og:description" name="description" content="Descripción Compartida">
    <meta name="description" content="Descripción Duplicada Ignorada">
  `;
  const meta = extractMetaTags(html);
  assert.equal(meta.get('og:title'), 'Primer Título');
  assert.equal(meta.get('og:description'), 'Descripción Compartida');
  assert.equal(meta.get('description'), 'Descripción Compartida');
});

test('setBoundedCache acota el tamaño de la caché y expulsa la entrada más antigua (política FIFO)', () => {
  resetMetadataCache();
  resetSearchCache();
  assert.equal(typeof MAX_CACHE_ENTRIES, 'number');
  assert.ok(MAX_CACHE_ENTRIES > 0);

  const cache = new Map();
  setBoundedCache(cache, 'k1', 'v1', 3);
  setBoundedCache(cache, 'k2', 'v2', 3);
  setBoundedCache(cache, 'k3', 'v3', 3);
  assert.equal(cache.size, 3);
  assert.deepEqual(Array.from(cache.keys()), ['k1', 'k2', 'k3']);

  // Al insertar k4 superando el límite, k1 debe ser expulsado (FIFO)
  setBoundedCache(cache, 'k4', 'v4', 3);
  assert.equal(cache.size, 3);
  assert.equal(cache.has('k1'), false);
  assert.deepEqual(Array.from(cache.keys()), ['k2', 'k3', 'k4']);

  // Actualizar una clave existente no debe expulsar entradas ni alterar el orden
  setBoundedCache(cache, 'k3', 'v3-updated', 3);
  assert.equal(cache.size, 3);
  assert.equal(cache.get('k3'), 'v3-updated');
  assert.deepEqual(Array.from(cache.keys()), ['k2', 'k3', 'k4']);

  // Probar que el límite por defecto MAX_CACHE_ENTRIES se respeta
  const defaultCache = new Map();
  for (let i = 0; i < MAX_CACHE_ENTRIES + 10; i++) {
    setBoundedCache(defaultCache, `item-${i}`, i);
  }
  assert.equal(defaultCache.size, MAX_CACHE_ENTRIES);
  assert.equal(defaultCache.has('item-0'), false);
  assert.equal(defaultCache.has('item-9'), false);
  assert.equal(defaultCache.has('item-10'), true);
  assert.equal(defaultCache.has(`item-${MAX_CACHE_ENTRIES + 9}`), true);
});

test('runBatchPipeline procesa álbumes de streaming emitiendo pistas en flujo continuo', async () => {
  resetSearchCache();
  resetMetadataCache();
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  await createFakeYtDlp(directory, [
    '[download] Destination: album_track.webm',
    'vidA1\tAlbum Track 1\tBand\t3:10\tBand',
    'vidA2\tAlbum Track 2\tBand\t3:20\tBand',
  ]);
  const originalPath = process.env.PATH;
  const originalFetch = globalThis.fetch;
  process.env.PATH = `${directory}${delimiter}${originalPath}`;

  globalThis.fetch = async () => new Response(JSON.stringify({
    results: [
      { wrapperType: 'collection', collectionName: 'Live Album', artistName: 'Band', releaseDate: '2024-01-01' },
      { wrapperType: 'track', trackName: 'Album Track 1', artistName: 'Band', collectionName: 'Live Album', trackNumber: 1, trackTimeMillis: 190000 },
      { wrapperType: 'track', trackName: 'Album Track 2', artistName: 'Band', collectionName: 'Live Album', trackNumber: 2, trackTimeMillis: 200000 },
    ],
  }), { status: 200 });

  const output = join(directory, 'output-pipeline-album');
  try {
    const results = await runBatchPipeline(['https://music.apple.com/us/album/live-album/999999999'], {
      format: 'mp3',
      output,
      concurrency: 2,
    });
    assert.equal(results.length, 2);
    assert.ok(results.every((r) => r.ok));
    assert.ok((await stat(output)).isDirectory());
  } finally {
    process.env.PATH = originalPath;
    globalThis.fetch = originalFetch;
    resetSearchCache();
    resetMetadataCache();
  }
});

test('readQueue respeta options.playlist al sanitizar enlaces de YouTube con list=', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  const filename = join(directory, 'playlist.txt');
  await writeFile(filename, 'https://www.youtube.com/watch?v=abc&list=PL12345&index=2\n');

  assert.deepEqual(
    await readQueue(filename, { playlist: false }),
    ['https://www.youtube.com/watch?v=abc']
  );
  assert.deepEqual(
    await readQueue(filename, { playlist: true }),
    ['https://www.youtube.com/watch?v=abc&list=PL12345']
  );
});

test('resolveStreamingMetadata asigna service "Apple Music" en el fallback JSON-LD de álbum', async () => {
  resetMetadataCache();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('itunes.apple.com')) {
      return new Response('', { status: 500 });
    }
    return new Response([
      '<script type="application/ld+json">',
      JSON.stringify({
        '@type': 'MusicAlbum',
        name: 'Random Access Memories',
        byArtist: [{ name: 'Daft Punk' }],
        datePublished: '2013-05-17',
        track: [
          { '@type': 'MusicRecording', name: 'Give Life Back to Music', duration: 'PT4M34S', position: 1 },
        ],
      }),
      '</script>',
    ].join(''), { status: 200 });
  };

  try {
    const meta = await resolveStreamingMetadata('https://music.apple.com/us/album/random-access-memories/617154241');
    assert.equal(meta.isAlbum, true);
    assert.equal(meta.service, 'Apple Music');
    assert.equal(meta.tracks[0].service, 'Apple Music');
  } finally {
    globalThis.fetch = originalFetch;
    resetMetadataCache();
  }
});

test('resolveStreamingMetadata usa el embed de Spotify (__NEXT_DATA__) como fallback para álbumes y duraciones', async () => {
  resetMetadataCache();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const str = String(url);
    if (str.includes('/embed/album/')) {
      return new Response(
        `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
          props: {
            pageProps: {
              state: {
                data: {
                  entity: {
                    type: 'album',
                    name: 'Random Access Memories',
                    subtitle: 'Daft Punk',
                    releaseDate: { isoString: '2013-05-17T00:00:00Z' },
                    trackList: [
                      { title: 'Give Life Back to Music', subtitle: 'Daft Punk', duration: 275386 },
                      { title: 'The Game of Love', subtitle: 'Daft Punk', duration: 322146 },
                    ],
                  },
                },
              },
            },
          },
        })}</script>`,
        { status: 200 }
      );
    }
    return new Response('<meta property="og:title" content="Listen to Random Access Memories - Album by Daft Punk | Spotify">', { status: 200 });
  };

  try {
    const meta = await resolveStreamingMetadata('https://open.spotify.com/album/4m2880jivSbbyEGAKfITCa');
    assert.equal(meta.isAlbum, true);
    assert.equal(meta.service, 'Spotify');
    assert.equal(meta.title, 'Random Access Memories');
    assert.equal(meta.artist, 'Daft Punk');
    assert.equal(meta.year, '2013');
    assert.equal(meta.tracks.length, 2);
    assert.equal(meta.tracks[0].title, 'Give Life Back to Music');
    assert.equal(meta.tracks[0].durationSeconds, 275);
    assert.equal(meta.tracks[0].track, '1/2');
  } finally {
    globalThis.fetch = originalFetch;
    resetMetadataCache();
  }
});

test('isStreamingUrl y resolveStreamingMetadata soportan playlists públicas de Spotify', async () => {
  assert.equal(isStreamingUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'), true);
  assert.equal(isStreamingUrl('https://open.spotify.com/intl-es/playlist/37i9dQZF1DXcBWIGoYBM5M'), true);

  resetMetadataCache();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const str = String(url);
    if (str.includes('/embed/playlist/')) {
      return new Response(
        `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
          props: {
            pageProps: {
              state: {
                data: {
                  entity: {
                    type: 'playlist',
                    name: 'Road Trip',
                    subtitle: 'Spotify',
                    trackList: [
                      { title: 'Babydoll', subtitle: 'Jamie Miller', duration: 178822 },
                      { title: 'BbY WOW', subtitle: 'KAROL G,\u00a0Judeline', duration: 225834 },
                    ],
                  },
                },
              },
            },
          },
        })}</script>`,
        { status: 200 }
      );
    }
    return new Response('<meta property="og:title" content="Road Trip">', { status: 200 });
  };

  try {
    const meta = await resolveStreamingMetadata('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M');
    assert.equal(meta.isPlaylist, true);
    assert.equal(meta.service, 'Spotify');
    assert.equal(meta.title, 'Road Trip');
    assert.equal(meta.artist, 'Spotify');
    assert.equal(meta.tracks.length, 2);
    assert.equal(meta.tracks[0].isPlaylistTrack, true);
    assert.equal(meta.tracks[0].playlistName, 'Road Trip');
    assert.equal(meta.tracks[0].durationSeconds, 179);
    assert.equal(meta.tracks[1].artist, 'KAROL G, Judeline');
  } finally {
    globalThis.fetch = originalFetch;
    resetMetadataCache();
  }
});

test('downloadOne actualiza el título final y la subcarpeta desde [ExtractAudio] Destination', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trackcli-test-'));
  const output = join(directory, 'music');
  const albumDir = join(output, 'Daft Punk - Discovery');
  await createFakeYtDlp(directory, [
    `[download] Destination: ${join(albumDir, '01 - One More Time.webm')}`,
    '[download] 100.0% of 4.20MiB at 2.10MiB/s',
    `[ExtractAudio] Destination: ${join(albumDir, '01 - One More Time.mp3')}`,
    '[Metadata] Adding metadata to file',
    '[EmbedThumbnail] ffmpeg: Adding thumbnail',
  ]);
  const originalPath = process.env.PATH;
  process.env.PATH = `${directory}${delimiter}${originalPath}`;
  try {
    const result = await downloadOne('https://example.com/one-more-time', {
      format: 'mp3', output, single: true,
    }, '[1/1]');
    assert.equal(result.title, '01 - One More Time.mp3');
    assert.equal(result.outputDir, albumDir);
    assert.equal(result.skipped, false);
  } finally {
    process.env.PATH = originalPath;
  }
});

test('formatYtDlpError reconoce verificación de bot con apóstrofo tipográfico y guía en HTTP 403', () => {
  const botCurly = formatYtDlpError('[youtube] cDAskmfxGxQ: Sign in to confirm you’re not a bot.', 1, null);
  assert.match(botCurly, /VPN/i);
  assert.match(botCurly, /cookies-from-browser/i);

  const botAscii = formatYtDlpError("Sign in to confirm you're not a bot.", 1, null);
  assert.match(botAscii, /bot verification/i);

  const forbidden = formatYtDlpError('ERROR: unable to download video data: HTTP Error 403: Forbidden', 1, null);
  assert.match(forbidden, /yt-dlp\[default\]/);
  assert.match(forbidden, /yt-dlp --rm-cache-dir/);
});
