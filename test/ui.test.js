import test from 'node:test';
import assert from 'node:assert/strict';
import { card, color, createSpinner, displayWidth, kvLines, stripAnsi, truncateAnsi } from '../src/ui.js';

test('stripAnsi remueve secuencias de escape ANSI', () => {
  assert.equal(stripAnsi(color.bold('Hola mundo')), 'Hola mundo');
  assert.equal(stripAnsi(color.cyan(color.dim('Texto'))), 'Texto');
  assert.equal(stripAnsi('Texto sin formato'), 'Texto sin formato');
});

test('truncateAnsi recorta respetando ancho visible y códigos ANSI', () => {
  assert.equal(truncateAnsi('Texto corto', 20), 'Texto corto');
  const truncated = truncateAnsi(color.bold('Super título demasiado largo para la caja'), 15);
  assert.equal(stripAnsi(truncated).length, 15);
  assert.ok(stripAnsi(truncated).endsWith('…'));
});

test('card produce un cuadro con bordes de ancho uniforme', () => {
  const originalLog = console.log;
  const loggedLines = [];
  console.log = (line) => loggedLines.push(stripAnsi(line));

  try {
    card('Empecemos', [
      'Escribe el nombre de una canción, pega un enlace o indica un .txt.',
      'Selección inteligente: descarga audio puro (evitando videoclips).',
    ]);

    assert.ok(loggedLines.length >= 5);
    const expectedWidth = displayWidth(loggedLines[0]);
    for (const line of loggedLines) {
      assert.equal(displayWidth(line), expectedWidth, `La línea "${line}" no tiene el ancho esperado de ${expectedWidth}`);
      assert.ok(line.startsWith('╭') || line.startsWith('├') || line.startsWith('│') || line.startsWith('╰'));
      assert.ok(line.endsWith('╮') || line.endsWith('┤') || line.endsWith('│') || line.endsWith('╯'));
    }
  } finally {
    console.log = originalLog;
  }
});

test('card mantiene dimensiones perfectas incluso con líneas extra largas', () => {
  const originalLog = console.log;
  const loggedLines = [];
  console.log = (line) => loggedLines.push(stripAnsi(line));

  try {
    card('Título muy largo', [
      'Esta es una línea excesivamente larga '.repeat(5),
      'Línea corta',
    ]);

    assert.ok(loggedLines.length >= 4);
    const expectedWidth = loggedLines[0].length;
    for (const line of loggedLines) {
      assert.equal(line.length, expectedWidth, `La línea "${line}" tiene ancho ${line.length}, se esperaba ${expectedWidth}`);
    }
  } finally {
    console.log = originalLog;
  }
});

test('badge genera etiquetas formateadas', () => {
  assert.equal(stripAnsi(color.badge('MP3')), '[MP3]');
});

test('createSpinner gestiona texto, estado y log sin romper la salida', () => {
  const originalLog = console.log;
  const originalError = console.error;
  const out = [];
  const err = [];
  console.log = (msg) => out.push(msg);
  console.error = (msg) => err.push(msg);

  try {
    const spinner = createSpinner('Iniciando…');
    assert.equal(spinner.text, 'Iniciando…');
    spinner.update('Procesando…');
    assert.equal(spinner.text, 'Procesando…');
    spinner.log('✔ pista lista');
    spinner.log('✖ pista fallida', true);
    spinner.stop();
    assert.deepEqual(out, ['✔ pista lista']);
    assert.deepEqual(err, ['✖ pista fallida']);
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
});

test('card devuelve el número exacto de líneas impresas', () => {
  const originalLog = console.log;
  const loggedLines = [];
  console.log = (line) => loggedLines.push(line);

  try {
    const count = card('Título', ['Línea 1', 'Línea 2']);
    assert.equal(count, loggedLines.length);
    assert.equal(count, 6);
  } finally {
    console.log = originalLog;
  }
});

test('displayWidth y card alinean correctamente caracteres CJK y emojis de doble ancho', () => {
  assert.equal(displayWidth('abc'), 3);
  assert.equal(displayWidth('夜に駆ける'), 10);
  assert.equal(displayWidth('🎵 Song'), 7);

  const originalLog = console.log;
  const loggedLines = [];
  console.log = (line) => loggedLines.push(stripAnsi(line));

  try {
    card('🎵 日本語タイトル', kvLines([
      ['Track', '夜に駆ける'],
      ['Artist', 'YOASOBI'],
    ]));
    const expectedWidth = displayWidth(loggedLines[0]);
    for (const line of loggedLines) {
      assert.equal(displayWidth(line), expectedWidth, `Ancho visual inconsistente en "${line}"`);
    }
  } finally {
    console.log = originalLog;
  }
});

test('selectItemInteractive maneja listas vacías y fallback en entornos no-TTY (5B)', async () => {
  const { selectItemInteractive } = await import('../src/ui.js');
  assert.equal(await selectItemInteractive([]), null);

  const items = [
    { title: 'Canción 1', artist: 'Artista 1' },
    { title: 'Canción 2', artist: 'Artista 2' },
  ];
  const selected = await selectItemInteractive(items, (i) => `${i.title} - ${i.artist}`, async () => '2');
  assert.deepEqual(selected, items[1]);
});
