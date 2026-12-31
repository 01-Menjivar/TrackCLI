import { existsSync, statSync } from 'node:fs';
import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import { parseOptions, sanitizeMediaUrl, sanitizeSearchQuery } from './args.js';
import { getConfigPath, loadConfig, resetConfig, setConfigValue } from './config.js';
import { findBestAudioSong, isStreamingUrl, isWebUrl, mapConcurrent, readQueue, resolveStreamingMetadata, runBatchPipeline, runQueue, searchSongs } from './download.js';
import { setupSignalHandlers, spawnTracked } from './process.js';
import { ensureRequirements, inspectRequirements } from './requirements.js';
import { card, color, createSpinner, header, kvLines, mark, selectItemInteractive, VERSION } from './ui.js';

const HELP = `
${color.bold('Usage')}
  trackcli                                interactive menu (search, downloads, config)
  trackcli <song>                         search and download a track
  trackcli <URL...>                       download from YouTube/yt-dlp URLs, or match Spotify/Apple Music links
  trackcli <file.txt>                     batch download from a list file
  trackcli search <song>                  explicit search
  trackcli download <URL...>              explicit download from links
  trackcli batch <file.txt>               explicit batch download from file
  trackcli config [set|reset]             manage TrackCLI global configuration
  trackcli doctor                         verify system dependencies
  trackcli update                         update TrackCLI to the latest version

${color.bold('Options')}
  --format <mp3|m4a|opus>                 Audio format (default: mp3)
  -o, --output <directory>                Destination folder (default: ./trackcli-downloads)
  -c, --concurrency <1-6>                 Simultaneous downloads in queues/batches (default: 3)
  -m, --no-cover / --cover                Skip or embed YouTube thumbnail as cover art (MP3/M4A only)
  -f, --overwrite / --no-overwrite        Overwrite or skip existing files in destination
  --playlist / --no-playlist              Download entire playlist or single track on URLs with &list=

${color.bold('Global Configuration')}
  trackcli config                         Display active preferences
  trackcli config set format opus         Set default audio format
  trackcli config set output ~/Music      Set default output directory
  trackcli config set concurrency 4       Set default download concurrency
  trackcli config set cover false         Disable cover art embedding by default
  trackcli config set overwrite true      Overwrite existing files by default
  trackcli config set playlist true       Download entire playlists by default
  trackcli config path                    Display path to config.json file
  trackcli config reset                   Reset configuration to default values

${color.bold('Examples')}
  trackcli "Artist - Song"
  trackcli "https://open.spotify.com/album/..." -o ~/Music
  trackcli list.txt -c 4
  trackcli search "Artist - Song" -m
  trackcli download "https://www.youtube.com/watch?v=..."
`;

function showHelp() {
  header();
  console.log(HELP);
}

export async function ask(question, defaultValue = '') {
  const suffix = defaultValue ? color.dim(` (${defaultValue})`) : '';
  const promptText = `${color.cyan('›')} ${question}${suffix}: `;

  if (!process.stdin.isTTY) {
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await terminal.question(promptText);
    terminal.close();
    return answer.trim() || defaultValue;
  }

  const ac = new AbortController();
  const terminal = createInterface({ input: process.stdin, output: process.stdout });

  const onData = (chunk) => {
    if (chunk.length === 1 && chunk[0] === 0x1b) {
      ac.abort();
    }
  };
  process.stdin.on('data', onData);

  try {
    const answer = await terminal.question(promptText, { signal: ac.signal });
    return answer.trim() || defaultValue;
  } catch (err) {
    if (err.name === 'AbortError') {
      if (process.stdout.isTTY) {
        process.stdout.write('\r\x1b[2K');
      }
      return null;
    }
    throw err;
  } finally {
    process.stdin.removeListener('data', onData);
    terminal.close();
  }
}

export function formatConfigSummary(cfg = {}) {
  const parts = [
    color.bold(cfg.format || 'mp3'),
    color.dim(cfg.output || './trackcli-downloads'),
    color.dim(`concurrency ${cfg.concurrency ?? 3}`),
    color.dim(cfg.cover !== false ? 'cover on' : 'cover off'),
  ];
  if (cfg.overwrite) parts.push(color.yellow('overwrite'));
  if (cfg.playlist) parts.push(color.cyan('playlist'));
  return `  ${parts.join(color.dim(' · '))}`;
}

export function resolveSummaryOutput(results, fallbackOutput) {
  const dirs = new Set(
    results
      .filter((item) => item?.ok && item.outputDir)
      .map((item) => item.outputDir)
  );
  return dirs.size === 1 ? [...dirs][0] : fallbackOutput;
}

export function summarizeResults(results) {
  let downloaded = 0;
  let skipped = 0;
  let failed = 0;
  for (const item of results) {
    if (!item?.ok) failed++;
    else if (item.skipped) skipped++;
    else downloaded++;
  }
  return { downloaded, skipped, failed, successful: downloaded + skipped };
}

function renderDownloadSummary(results, elapsed, fallbackOutput, singleTrack = false) {
  const { downloaded, skipped, failed } = summarizeResults(results);
  const displayOutput = resolveSummaryOutput(results, fallbackOutput);

  console.log('');
  if (failed === 0) {
    if (singleTrack) {
      if (skipped === 1 && downloaded === 0) {
        console.log(mark('success', `${color.cyan('Already exists')} ${color.dim(`(${elapsed}s) →`)} ${color.dim(displayOutput)} ${color.dim('(use -f to overwrite)')}\n`));
      } else {
        console.log(mark('success', `${color.green('Download completed')} ${color.dim(`(${elapsed}s) →`)} ${color.dim(displayOutput)}\n`));
      }
      return;
    }

    const countParts = [];
    if (downloaded > 0) countParts.push(color.green(`${downloaded} downloaded`));
    if (skipped > 0) countParts.push(color.dim(`${skipped} skipped (already existed)`));
    const title = downloaded === 0 && skipped > 0
      ? color.cyan('✔ All tracks already exist')
      : color.green('✔ Download completed');

    card(title, kvLines([
      ['Tracks', `${countParts.join(color.dim(' · '))} ${color.dim(`(${elapsed}s)`)}`],
      ['Output', displayOutput],
    ]));
    return;
  }

  const countParts = [];
  if (downloaded > 0) countParts.push(color.green(`${downloaded} downloaded`));
  if (skipped > 0) countParts.push(color.dim(`${skipped} skipped`));
  countParts.push(color.red(`${failed} failed`));

  const failedLines = results
    .filter((item) => !item.ok)
    .map((item) => `  ${color.red('✖')} ${color.bold(item.display || item.title || item.url || 'Track')}: ${color.dim(item.error || 'Download failed')}`);

  card(color.yellow('▲ Download with warnings'), [
    ...kvLines([
      ['Tracks', `${countParts.join(color.dim(' · '))} ${color.dim(`(${elapsed}s)`)}`],
      ['Output', displayOutput],
    ]),
    '',
    color.bold('Failed tracks:'),
    ...failedLines.slice(0, 10),
    ...(failedLines.length > 10 ? [`  ${color.dim(`... and ${failedLines.length - 10} more`)}`] : []),
  ]);
}

async function interactiveConfig(activeConfig) {
  let renderedLines = 0;
  let notice = '';

  const clearPrevious = () => {
    if (!process.stdout.isTTY || renderedLines <= 0) return;
    for (let i = 0; i < renderedLines; i++) {
      process.stdout.write('\x1b[1A\x1b[2K');
    }
    renderedLines = 0;
  };

  while (true) {
    clearPrevious();
    const cfg = await loadConfig();
    const configPath = getConfigPath();
    const lines = kvLines([
      ['Format', color.bold(cfg.format)],
      ['Output', color.bold(cfg.output)],
      ['Concurrency', color.bold(String(cfg.concurrency))],
      ['Cover art', color.bold(cfg.cover !== false ? 'enabled' : 'disabled')],
      ['Overwrite', color.bold(cfg.overwrite ? 'enabled' : 'disabled')],
      ['Playlist mode', color.bold(cfg.playlist ? 'full playlist' : 'single track only')],
      ['Config file', color.dim(configPath)],
    ]);
    renderedLines = card('⚙ Current Configuration', lines);
    if (notice) {
      console.log(notice);
      renderedLines += notice.split('\n').length;
      notice = '';
    }

    const CONFIG_ACTIONS = [
      { id: 'format', label: `Audio format ${color.dim(`(${cfg.format})`)}` },
      { id: 'output', label: `Output directory ${color.dim(`(${cfg.output})`)}` },
      { id: 'concurrency', label: `Download concurrency ${color.dim(`(${cfg.concurrency})`)}` },
      { id: 'cover', label: `Cover thumbnail (MP3/M4A) ${color.dim(`(${cfg.cover !== false ? 'enabled' : 'disabled'})`)}` },
      { id: 'overwrite', label: `File overwrite ${color.dim(`(${cfg.overwrite ? 'enabled' : 'disabled'})`)}` },
      { id: 'playlist', label: `Playlist behavior ${color.dim(`(${cfg.playlist ? 'full playlist' : 'single track only'})`)}` },
      { id: 'reset', label: 'Reset to default values' },
      { id: 'back', label: '← Back to main menu' },
    ];

    const action = await selectItemInteractive(
      CONFIG_ACTIONS,
      (item) => item.label,
      ask,
      { title: color.bold('Select an option to configure:'), clearOnSelect: true }
    );

    if (!action || action.id === 'back') {
      clearPrevious();
      return cfg;
    }

    if (action.id === 'format') {
      const FORMAT_OPTIONS = [
        { id: 'mp3', label: 'mp3  · Re-encoded (VBR 0) · Universal compatibility' },
        { id: 'm4a', label: 'm4a  · Native AAC (~128 kbps on YouTube) · Apple / iOS devices' },
        { id: 'opus', label: 'opus · Native Opus stream when available · No cover thumbnail' },
      ];
      const selectedFormat = await selectItemInteractive(
        FORMAT_OPTIONS,
        (item) => item.label,
        ask,
        { title: color.bold('Select audio format:'), clearOnSelect: true }
      );
      if (selectedFormat) {
        await setConfigValue('format', selectedFormat.id);
        notice = mark('success', `Format updated to: ${color.bold(selectedFormat.id)}`);
      }
    } else if (action.id === 'output') {
      const newOutput = await ask('New destination directory', cfg.output);
      if (newOutput === null) continue;
      renderedLines += 1;
      if (newOutput && newOutput !== cfg.output) {
        await setConfigValue('output', newOutput);
        notice = mark('success', `Output directory updated to: ${color.bold(newOutput)}`);
      }
    } else if (action.id === 'concurrency') {
      const newConcurrency = await ask('Concurrency (1 to 6 simultaneous downloads)', String(cfg.concurrency));
      if (newConcurrency === null) continue;
      renderedLines += 1;
      if (newConcurrency) {
        try {
          await setConfigValue('concurrency', newConcurrency);
          notice = mark('success', `Concurrency updated to: ${color.bold(newConcurrency)}`);
        } catch (err) {
          notice = mark('error', err.message);
        }
      }
    } else if (action.id === 'cover') {
      const COVER_OPTIONS = [
        { id: 'true', label: 'Enabled  · Embed YouTube thumbnail in MP3/M4A (default)' },
        { id: 'false', label: 'Disabled · Skip thumbnail; metadata tags are still written (-m / --no-cover)' },
      ];
      const choice = await selectItemInteractive(
        COVER_OPTIONS,
        (item) => item.label,
        ask,
        { title: color.bold('Cover art in audio files:'), clearOnSelect: true }
      );
      if (choice) {
        await setConfigValue('cover', choice.id);
        notice = mark('success', `Cover art ${choice.id === 'true' ? 'enabled' : 'disabled'}`);
      }
    } else if (action.id === 'overwrite') {
      const OVERWRITE_OPTIONS = [
        { id: 'false', label: 'Disabled · Skip download if file already exists (safe, default)' },
        { id: 'true', label: 'Enabled · Always overwrite existing files (-f / --overwrite)' },
      ];
      const choice = await selectItemInteractive(
        OVERWRITE_OPTIONS,
        (item) => item.label,
        ask,
        { title: color.bold('File overwrite:'), clearOnSelect: true }
      );
      if (choice) {
        await setConfigValue('overwrite', choice.id);
        notice = mark('success', `File overwrite ${choice.id === 'true' ? 'enabled' : 'disabled'}`);
      }
    } else if (action.id === 'playlist') {
      const PLAYLIST_OPTIONS = [
        { id: 'false', label: 'Single track only · Ignore list= on individual videos (default)' },
        { id: 'true', label: 'Download entire playlist · Download all videos in the playlist (--playlist)' },
      ];
      const choice = await selectItemInteractive(
        PLAYLIST_OPTIONS,
        (item) => item.label,
        ask,
        { title: color.bold('Playlist behavior:'), clearOnSelect: true }
      );
      if (choice) {
        await setConfigValue('playlist', choice.id);
        notice = mark('success', `Playlist behavior: ${choice.id === 'true' ? 'download entire playlist' : 'single track only'}`);
      }
    } else if (action.id === 'reset') {
      const confirmRaw = await ask('Reset all settings to defaults? [y/N]', 'n');
      if (confirmRaw === null) continue;
      renderedLines += 1;
      const confirm = confirmRaw.toLowerCase();
      if (confirm === 'y' || confirm === 'yes' || confirm === 's' || confirm === 'si') {
        await resetConfig();
        notice = mark('success', 'Configuration reset to default values.');
      } else {
        notice = mark('info', color.dim('Reset cancelled.'));
      }
    }
  }
}

async function interactiveMenu(userConfig = {}) {
  if (!process.stdin.isTTY) {
    showHelp();
    return;
  }
  header();

  let activeConfig = { ...userConfig };
  console.log(`${formatConfigSummary(activeConfig)}\n`);

  const MENU_OPTIONS = [
    { id: 'search', label: 'Search and download track' },
    { id: 'download', label: 'Download link or album (URL)' },
    { id: 'batch', label: 'Download from list file (.txt)' },
    { id: 'config', label: 'Settings & Configuration' },
    { id: 'doctor', label: 'System Diagnostics' },
    { id: 'update', label: 'Check for updates' },
    { id: 'exit', label: 'Exit' },
  ];

  while (true) {
    const selected = await selectItemInteractive(
      MENU_OPTIONS,
      (item) => item.label,
      ask,
      { title: color.bold('What would you like to do?'), clearOnSelect: true }
    );

    if (!selected || selected.id === 'exit') {
      console.log(color.dim('\n✦ Goodbye!\n'));
      break;
    }

    if (selected.id === 'search') {
      const rawQuery = await ask('Artist - Song');
      if (rawQuery === null) continue;
      const query = sanitizeSearchQuery(rawQuery);
      if (query) {
        console.log('');
        try {
          const tokens = ['--format', activeConfig.format || 'mp3', '--output', activeConfig.output || './trackcli-downloads'];
          await executeSearchInteractive(query, tokens, activeConfig);
        } catch (err) {
          console.log(mark('error', err.message));
        }
      }
      console.log('');
    } else if (selected.id === 'download') {
      const rawUrl = await ask('YouTube, Spotify, or Apple Music link');
      if (rawUrl === null) continue;
      const url = isWebUrl(rawUrl) ? sanitizeMediaUrl(rawUrl, activeConfig) : sanitizeSearchQuery(rawUrl);
      if (url) {
        console.log('');
        try {
          const tokens = [url, '--format', activeConfig.format || 'mp3', '--output', activeConfig.output || './trackcli-downloads'];
          await executeDownload(tokens, activeConfig);
        } catch (err) {
          console.log(mark('error', err.message));
        }
      }
      console.log('');
    } else if (selected.id === 'batch') {
      const rawFilePath = await ask('Path to list file (.txt — you can drag & drop)');
      if (rawFilePath === null) continue;
      const filePath = rawFilePath.trim().replace(/^['"]+|['"]+$/g, '');
      if (filePath) {
        console.log('');
        try {
          const tokens = ['--format', activeConfig.format || 'mp3', '--output', activeConfig.output || './trackcli-downloads'];
          await executeBatch(filePath, tokens, activeConfig);
        } catch (err) {
          console.log(mark('error', err.message));
        }
      }
      console.log('');
    } else if (selected.id === 'config') {
      activeConfig = await interactiveConfig(activeConfig);
      console.log(`${formatConfigSummary(activeConfig)}\n`);
    } else if (selected.id === 'doctor') {
      await doctor({ showHeader: false });
      console.log('');
    } else if (selected.id === 'update') {
      await update({ showHeader: false });
      console.log('');
    }
  }
}

async function resolveCollectionJobs(meta, concurrency, onProgress = null) {
  let done = 0;
  return mapConcurrent(meta.tracks, concurrency, async (trackMeta) => {
    const metadata = meta.isPlaylist
      ? {
          ...trackMeta,
          isPlaylistTrack: true,
          playlistName: meta.title || trackMeta.playlistName,
        }
      : {
          ...trackMeta,
          isAlbumTrack: true,
          album: meta.title || trackMeta.album,
          albumArtist: meta.artist || trackMeta.albumArtist || trackMeta.artist,
        };
    let job;
    try {
      const song = await findBestAudioSong(trackMeta.query, trackMeta.durationSeconds || 0, trackMeta.artist);
      job = {
        url: song.url,
        metadata,
        display: `${trackMeta.title} · ${trackMeta.artist || song.uploader}`,
      };
    } catch {
      job = {
        url: `ytsearch1:${trackMeta.query} audio`,
        metadata,
        display: `${trackMeta.title} (direct search)`,
      };
    }
    done++;
    if (onProgress) onProgress(done, meta.tracks.length, job);
    return job;
  });
}

async function executeDownload(tokens, userConfig = {}) {
  const { options, positional } = parseOptions(tokens, userConfig);
  if (!positional.length) throw new Error('Specify at least one link. Example: trackcli download <URL>');
  await ensureRequirements();

  const sanitizedPositional = positional.map((url) => isWebUrl(url) ? sanitizeMediaUrl(url, options) : sanitizeSearchQuery(url));
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 3, 6));

  if (sanitizedPositional.length === 1) {
    const url = sanitizedPositional[0];
    const jobs = [];
    if (isStreamingUrl(url)) {
      const spinner = createSpinner(`Extracting information from ${color.bold(url)}…`);
      let meta;
      try {
        meta = await resolveStreamingMetadata(url);
      } finally {
        spinner.stop();
      }
      if (!meta) {
        throw new Error(`Could not read metadata from ${url}. Make sure it is a public link.`);
      }

      if ((meta.isAlbum || meta.isPlaylist) && meta.tracks?.length) {
        if (meta.isPlaylist) {
          const playlistRows = [
            ['Playlist', color.bold(meta.title)],
            ['Curator', meta.artist || color.dim('(unknown)')],
            ['Tracks', `${meta.tracks.length} songs`],
          ];
          if (meta.service === 'Spotify' && meta.tracks.length >= 100) {
            playlistRows.push(['Note', color.dim('Spotify embeds expose up to 100 tracks')]);
          }
          card(`✦ ${meta.service} playlist detected (${meta.tracks.length} tracks)`, kvLines(playlistRows));
        } else {
          card(`✦ ${meta.service} album detected (${meta.tracks.length} tracks)`, kvLines([
            ['Album', color.bold(meta.title)],
            ['Artist', meta.artist || color.dim('(unknown)')],
            ['Year', meta.year || color.dim('(unknown)')],
            ['Tracks', `${meta.tracks.length} songs`],
          ]));
        }
        console.log('');

        const collectionSpinner = createSpinner(`Locating audio for ${meta.tracks.length} songs in parallel…`);
        let collectionJobs;
        try {
          collectionJobs = await resolveCollectionJobs(meta, Math.min(concurrency, 3), (done, total, job) => {
            if (job?.display) {
              collectionSpinner.update(`Analyzing (${done}/${total}): ${job.display}`);
            }
          });
        } finally {
          collectionSpinner.stop();
        }
        jobs.push(...collectionJobs);
      } else {
        if (!meta.query) {
          throw new Error(`Could not read metadata from ${url}. Make sure it is a public track link.`);
        }
        console.log(mark('info', `${meta.service}: ${color.bold(meta.title)} · ${meta.artist || color.dim('(unknown)')}${meta.album ? color.dim(` [${meta.album}]`) : ''}\n`));
        const songSpinner = createSpinner(`Matching audio on YouTube for ${color.bold(meta.title)}…`);
        try {
          const song = await findBestAudioSong(meta.query, meta.durationSeconds || 0, meta.artist);
          jobs.push({ url: song.url, metadata: meta });
        } finally {
          songSpinner.stop();
        }
      }
    } else {
      jobs.push({ url });
    }

    await executeQueue(jobs, options, true);
    return;
  }

  // Multiple URLs in download command: resolve in parallel
  const spinner = createSpinner(`Analyzing ${sanitizedPositional.length} links in parallel…`);
  let rawJobs;
  try {
    rawJobs = await mapConcurrent(sanitizedPositional, concurrency, async (url) => {
      if (isStreamingUrl(url)) {
        const meta = await resolveStreamingMetadata(url);
        if (!meta) return [{ url }];
        if ((meta.isAlbum || meta.isPlaylist) && meta.tracks?.length) {
          return resolveCollectionJobs(meta, Math.min(concurrency, 3));
        }
        if (meta.query) {
          try {
            const song = await findBestAudioSong(meta.query, meta.durationSeconds || 0, meta.artist);
            return [{ url: song.url, metadata: meta }];
          } catch {
            return [{ url: `ytsearch1:${meta.query} audio`, metadata: meta }];
          }
        }
      }
      return [{ url }];
    });
  } finally {
    spinner.stop();
  }

  const jobs = rawJobs.flat().filter(Boolean);
  await executeQueue(jobs, options, true);
}

async function executeBatch(filename, tokens, userConfig = {}) {
  if (!filename || filename.startsWith('--')) throw new Error('Specify the .txt file. Example: trackcli batch list.txt');
  const { options, positional } = parseOptions(tokens, userConfig);
  if (positional.length) throw new Error('The file name must immediately follow batch.');
  const entries = await readQueue(filename, options);
  console.log(mark('info', `${color.bold(entries.length)} item${entries.length === 1 ? '' : 's'} in ${color.dim(filename)} (concurrency: ${options.concurrency})\n`));
  await ensureRequirements();

  console.log(mark('info', `Destination: ${color.dim(options.output)}\n`));
  const startTime = Date.now();
  const results = await runBatchPipeline(entries, options);
  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

  if (!results.length) {
    throw new Error('No downloadable entries found in the list. Check your Spotify or Apple Music links.');
  }

  renderDownloadSummary(results, elapsed, options.output, false);
  if (results.some((item) => !item.ok)) process.exitCode = 1;
}

async function executeSearchInteractive(initialQuery, tokens, userConfig = {}) {
  const { options } = parseOptions(tokens, userConfig);
  await ensureRequirements();

  let query = sanitizeSearchQuery(initialQuery);

  while (query) {
    const spinner = createSpinner(`Searching for ${color.bold(query)}…`);
    let candidates = [];
    try {
      candidates = await searchSongs(query, 5);
      spinner.stop();
    } catch {
      spinner.fail(`No results found for: ${query}`);
      const retryQuery = await ask('Enter another search query (or Enter to cancel)');
      if (!retryQuery) return;
      query = sanitizeSearchQuery(retryQuery);
      continue;
    }

    if (!candidates.length) {
      console.log(mark('warn', 'No audio results found.'));
      const retryQuery = await ask('Enter another search query (or Enter to cancel)');
      if (!retryQuery) return;
      query = sanitizeSearchQuery(retryQuery);
      continue;
    }

    const coverNotice = (options.cover === false || options.thumbnail === false) ? color.dim(' · no cover') : '';
    const formatTag = `${options.format.toUpperCase()}${coverNotice}`;
    const choices = [...candidates, { isRetry: true }];

    const selected = await selectItemInteractive(
      choices,
      (c) => c.isRetry
        ? color.cyan('↺ Search again…')
        : `${c.title} ${color.dim(`[${c.duration}] · ${c.uploader}`)}`,
      ask,
      {
        title: `${color.bold(`Results for "${query}"`)} ${color.dim(`(${formatTag})`)}`,
        clearOnSelect: true,
      }
    );

    if (!selected) {
      console.log(color.dim('Download cancelled.'));
      return;
    }

    if (selected.isRetry) {
      const retryQuery = await ask('Enter another search query (or Enter to cancel)');
      if (!retryQuery) {
        console.log(color.dim('Download cancelled.'));
        return;
      }
      query = sanitizeSearchQuery(retryQuery);
      continue;
    }

    console.log(mark('info', `Selected: ${color.bold(selected.title)} ${color.dim(`[${selected.duration}] · ${selected.uploader}`)} ${color.dim(`(${formatTag})`)}\n`));
    await executeQueue([selected.url], options, true);
    return;
  }
}

async function executeSearch(tokens, userConfig = {}) {
  const { options, positional } = parseOptions(tokens, userConfig);
  const query = sanitizeSearchQuery(positional.join(' '));
  if (!query) throw new Error('Specify the track name. Example: trackcli search "Artist - Song"');
  await ensureRequirements();

  const spinner = createSpinner(`Searching for ${color.bold(query)}…`);
  let song;
  try {
    song = await findBestAudioSong(query);
    spinner.stop();
  } catch (err) {
    spinner.fail(`No results found for: ${query}`);
    throw err;
  }

  const coverNotice = (options.cover === false || options.thumbnail === false) ? color.dim(' · no cover') : '';
  const formatTag = `${options.format.toUpperCase()}${coverNotice}`;

  console.log(mark('info', `Found: ${color.bold(song.title)} ${color.dim(`[${song.duration}] · ${song.uploader}`)} ${color.dim(`(${formatTag})`)}\n`));
  await executeQueue([song.url], options, true);
}

async function executeConfig(tokens) {
  header();
  const [subcommand, key, value] = tokens;

  if (!subcommand) {
    const cfg = await loadConfig();
    const configPath = getConfigPath();
    const lines = kvLines([
      ['Format', color.bold(cfg.format)],
      ['Output', color.bold(cfg.output)],
      ['Concurrency', color.bold(String(cfg.concurrency))],
      ['Cover art', color.bold(cfg.cover !== false ? 'enabled' : 'disabled')],
      ['Overwrite', color.bold(cfg.overwrite ? 'enabled' : 'disabled')],
      ['Playlist mode', color.bold(cfg.playlist ? 'full playlist' : 'single track only')],
      ['Config file', color.dim(configPath)],
    ]);
    card('⚙ TrackCLI Configuration', lines);
    console.log(`\n${color.bold('Available commands:')}`);
    console.log(`  ${color.cyan('trackcli config set <key> <value>')}`);
    console.log(`    ${color.dim('format          ')} mp3 | m4a | opus`);
    console.log(`    ${color.dim('output          ')} ~/Music`);
    console.log(`    ${color.dim('concurrency     ')} 1 to 6`);
    console.log(`    ${color.dim('cover           ')} true | false`);
    console.log(`    ${color.dim('overwrite       ')} true | false`);
    console.log(`    ${color.dim('playlist        ')} true | false`);
    console.log(`  ${color.cyan('trackcli config reset')}               ${color.dim('Reset configuration to default values')}`);
    console.log(`  ${color.cyan('trackcli config path')}                ${color.dim('Display path to config.json file')}\n`);
    return;
  }

  if (subcommand === 'path') {
    console.log(getConfigPath());
    return;
  }

  if (subcommand === 'reset') {
    await resetConfig();
    console.log(mark('success', 'Configuration reset to default values.\n'));
    return;
  }

  if (subcommand === 'set') {
    if (!key || value === undefined) {
      throw new Error('Usage: trackcli config set <key> <value>. Example: trackcli config set format m4a');
    }
    const updated = await setConfigValue(key, value);
    const canonicalKeyMap = {
      thumbnail: 'cover',
      minimal: 'cover',
      force: 'overwrite',
    };
    const displayKey = canonicalKeyMap[key] || key;
    console.log(mark('success', `Configuration updated: ${color.bold(displayKey)} = ${color.bold(String(updated[displayKey]))}\n`));
    return;
  }

  throw new Error(`Unknown subcommand: "${subcommand}". Run "trackcli config".`);
}

async function executeQueue(urls, options, requirementsAlreadyChecked = false) {
  if (!requirementsAlreadyChecked) await ensureRequirements();
  if (!urls.length) throw new Error('No tracks to download.');
  if (urls.length > 1) {
    console.log(mark('info', `Destination: ${color.dim(options.output)}\n`));
  }
  const startTime = Date.now();
  const results = await runQueue(urls, options);
  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

  renderDownloadSummary(results, elapsed, options.output, urls.length === 1);
  if (results.some((item) => !item.ok)) process.exitCode = 1;
}

async function doctor({ showHeader = true } = {}) {
  if (showHeader) header();
  const spinner = createSpinner('Checking dependencies…');
  const status = await inspectRequirements();
  spinner.stop();

  card('◆ System Diagnostics', kvLines([
    ['yt-dlp', status.ytDlp ? mark('success', status.ytDlp) : mark('error', 'not found')],
    ['ffmpeg', status.ffmpeg ? mark('success', status.ffmpeg) : mark('error', 'not found')],
    ['node', mark('success', process.version)],
  ]));

  if (!status.ytDlp || !status.ffmpeg) {
    console.log(`\n${color.bold('Installation:')}`);
    if (process.platform === 'darwin') console.log(`  ${color.cyan('brew install yt-dlp ffmpeg')}`);
    else if (process.platform === 'win32') console.log(`  ${color.cyan('winget install yt-dlp.yt-dlp Gyan.FFmpeg')}`);
    else console.log(`  ${color.cyan('sudo apt install yt-dlp ffmpeg')}`);
  } else {
    const updateCmd = process.platform === 'darwin'
      ? `${color.cyan('brew upgrade yt-dlp')} ${color.dim('or')} ${color.cyan('pip install -U "yt-dlp[default]"')}`
      : process.platform === 'win32'
        ? `${color.cyan('winget upgrade yt-dlp.yt-dlp')} ${color.dim('or')} ${color.cyan('pip install -U "yt-dlp[default]"')}`
        : `${color.cyan('pip install -U "yt-dlp[default]"')} ${color.dim('or')} ${color.cyan('yt-dlp -U')}`;
    console.log(`\n${color.bold('YouTube troubleshooting:')}`);
    console.log(`  ${color.dim('Update yt-dlp:')} ${updateCmd}`);
    console.log(`  ${color.dim('Clear cache:  ')} ${color.cyan('yt-dlp --rm-cache-dir')} ${color.dim('(fixes most HTTP 403 errors; disable VPN if bot-checked)')}`);
  }
}

async function update({ showHeader = true } = {}) {
  if (showHeader) header();
  const spinner = createSpinner('Checking for TrackCLI updates on npm…');

  let latestVersion = '';
  try {
    const res = await fetch('https://registry.npmjs.org/@oscar_ayala/trackcli/latest', {
      headers: { 'User-Agent': 'TrackCLI' },
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.version) latestVersion = String(data.version);
    }
  } catch {}

  if (latestVersion && latestVersion === VERSION) {
    spinner.stop();
    card(color.green('✔ TrackCLI is already up to date'), kvLines([
      ['Version', color.green(`v${VERSION}`)],
      ['Source', 'npm (@oscar_ayala/trackcli)'],
    ]));
    return;
  }

  const targetLabel = latestVersion ? `v${latestVersion}` : 'latest';
  spinner.text = `Installing TrackCLI ${targetLabel}…`;

  const child = spawnTracked('npm', ['install', '--global', '@oscar_ayala/trackcli@latest'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    // npm is a .cmd shim on Windows. Its arguments are fixed constants here.
    shell: process.platform === 'win32',
  });

  let errorOut = '';
  child.stderr?.on('data', (d) => { errorOut += d; });

  const exitCode = await new Promise((resolve) => {
    child.on('error', () => resolve(1));
    child.on('close', resolve);
  });

  spinner.stop();

  if (exitCode === 0) {
    card(color.green('✔ TrackCLI updated successfully'), kvLines([
      ['Version', color.green(targetLabel)],
      ['Source', 'npm (@oscar_ayala/trackcli)'],
    ]));
  } else {
    card(color.yellow('▲ Could not complete automatic update'), kvLines([
      ['Detail', errorOut.trim() || 'Permission or network error'],
      ['Action', color.cyan('npm install -g @oscar_ayala/trackcli@latest')],
    ]));
    process.exitCode = 1;
  }
}

function isBatchListFile(filePath) {
  if (typeof filePath !== 'string' || !filePath) return false;
  if (filePath.endsWith('.txt')) return true;
  try {
    return existsSync(filePath) && statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export async function run(argv) {
  setupSignalHandlers();
  const [command, ...rest] = argv;
  if (['help', '--help', '-h'].includes(command)) return showHelp();
  if (['version', '--version', '-v'].includes(command)) return console.log(`TrackCLI ${VERSION}`);
  if (command === 'doctor') return doctor();
  if (command === 'update' || command === 'upgrade') return update();
  if (command === 'config') return executeConfig(rest);

  const userConfig = await loadConfig();
  if (!command || command === 'interactive' || command === 'menu') return interactiveMenu(userConfig);
  if (command === 'search' || command === 'find') {
    header();
    const { positional } = parseOptions(rest, userConfig);
    const query = sanitizeSearchQuery(positional.join(' '));
    if (!query) throw new Error('Specify the track name. Example: trackcli search "Artist - Song"');
    if (process.stdin.isTTY) {
      return executeSearchInteractive(query, rest, userConfig);
    }
    return executeSearch(rest, userConfig);
  }
  if (command === 'download' || command === 'get') {
    header();
    return executeDownload(rest, userConfig);
  }
  if (command === 'batch') {
    header();
    const [filename, ...tokens] = rest;
    return executeBatch(filename, tokens, userConfig);
  }

  // --- Despacho inteligente (Smart CLI Routing) ---
  if (isWebUrl(command) || isStreamingUrl(command)) {
    header();
    return executeDownload(argv, userConfig);
  }

  if (isBatchListFile(command)) {
    header();
    return executeBatch(command, rest, userConfig);
  }

  if (!command.startsWith('-') || argv.some((arg) => !arg.startsWith('-'))) {
    header();
    const { positional } = parseOptions(argv, userConfig);
    const query = sanitizeSearchQuery(positional.join(' '));
    if (process.stdin.isTTY && query) {
      return executeSearchInteractive(query, argv, userConfig);
    }
    return executeSearch(argv, userConfig);
  }

  throw new Error(`Unrecognized command: "${command}". Run "trackcli help".`);
}
