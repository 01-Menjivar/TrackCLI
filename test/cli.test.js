import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ask, formatConfigSummary, resolveSummaryOutput, run, summarizeResults } from '../src/cli.js';
import { stripAnsi } from '../src/ui.js';

test('Smart CLI Routing: detecta y procesa ayuda y versión', async () => {
  let logOut = '';
  const originalLog = console.log;
  console.log = (...args) => { logOut += args.join(' ') + '\n'; };

  try {
    await run(['--version']);
    assert.ok(logOut.includes('TrackCLI'));

    logOut = '';
    await run(['--help']);
    assert.ok(logOut.includes('Usage'));
    assert.ok(logOut.includes('trackcli <song>'));
  } finally {
    console.log = originalLog;
  }
});

test('Smart CLI Routing: rechaza comandos y banderas inválidas', async () => {
  await assert.rejects(
    () => run(['--opcion-invalida']),
    /Unrecognized command/
  );

  await assert.rejects(
    () => run(['Artista - Canción', '--opcion-invalida']),
    /Unknown option --opcion-invalida/
  );
});

test('Smart CLI Routing: sin argumentos en entorno no-TTY muestra ayuda', async () => {
  let logOut = '';
  const originalLog = console.log;
  console.log = (...args) => { logOut += args.join(' ') + '\n'; };

  try {
    await run([]);
    assert.ok(logOut.includes('TrackCLI'));
    assert.ok(logOut.includes('interactive menu'));
  } finally {
    console.log = originalLog;
  }
});

test('ask: cancela con Esc devolviendo null en entornos TTY', async () => {
  const originalIsTTY = process.stdin.isTTY;
  process.stdin.isTTY = true;

  try {
    const askPromise = ask('Test prompt');
    process.stdin.emit('data', Buffer.from([0x1b]));
    const result = await askPromise;
    assert.equal(result, null);
  } finally {
    process.stdin.isTTY = originalIsTTY;
  }
});

test('config set muestra la clave canónica y valor real al usar alias como minimal o force', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'trackcli-cli-config-'));
  const originalEnv = process.env.TRACKCLI_CONFIG_DIR;
  const originalLog = console.log;
  let logOut = '';
  process.env.TRACKCLI_CONFIG_DIR = tempDir;
  console.log = (...args) => { logOut += args.join(' ') + '\n'; };

  try {
    await run(['config', 'set', 'minimal', 'true']);
    assert.ok(logOut.includes('cover'));
    assert.ok(logOut.includes('false'));
    assert.ok(!logOut.includes('undefined'));

    logOut = '';
    await run(['config', 'set', 'force', 'true']);
    assert.ok(logOut.includes('overwrite'));
    assert.ok(logOut.includes('true'));
    assert.ok(!logOut.includes('undefined'));
  } finally {
    console.log = originalLog;
    if (originalEnv === undefined) delete process.env.TRACKCLI_CONFIG_DIR;
    else process.env.TRACKCLI_CONFIG_DIR = originalEnv;
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('formatConfigSummary resume preferencias activas de forma compacta', () => {
  const plain = stripAnsi(formatConfigSummary({
    format: 'opus',
    output: '/tmp/music',
    concurrency: 4,
    cover: false,
    overwrite: true,
    playlist: true,
  }));
  assert.ok(plain.includes('opus'));
  assert.ok(plain.includes('/tmp/music'));
  assert.ok(plain.includes('concurrency 4'));
  assert.ok(plain.includes('cover off'));
  assert.ok(plain.includes('overwrite'));
  assert.ok(plain.includes('playlist'));
});

test('summarizeResults y resolveSummaryOutput separan descargados, omitidos, fallidos y subcarpeta común', () => {
  const results = [
    { ok: true, skipped: false, outputDir: '/music/Artist - Album' },
    { ok: true, skipped: true, outputDir: '/music/Artist - Album' },
    { ok: false, error: 'HTTP 403' },
  ];
  assert.deepEqual(summarizeResults(results), {
    downloaded: 1,
    skipped: 1,
    failed: 1,
    successful: 2,
  });
  assert.equal(resolveSummaryOutput(results, '/music'), '/music/Artist - Album');
  assert.equal(
    resolveSummaryOutput([
      { ok: true, outputDir: '/music/Album A' },
      { ok: true, outputDir: '/music/Album B' },
    ], '/music'),
    '/music'
  );
});

test('doctor muestra diagnóstico del sistema y guía según dependencias instaladas', async () => {
  let logOut = '';
  const originalLog = console.log;
  console.log = (...args) => { logOut += args.join(' ') + '\n'; };

  try {
    await run(['doctor']);
    const plain = stripAnsi(logOut);
    assert.ok(plain.includes('System Diagnostics'));
    if (plain.includes('not found')) {
      assert.ok(plain.includes('Installation:'));
    } else {
      assert.ok(plain.includes('yt-dlp --rm-cache-dir'));
    }
  } finally {
    console.log = originalLog;
  }
});
