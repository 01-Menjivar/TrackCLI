import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const VERSION = require('../package.json').version;

const isOutputColorable = process.env.FORCE_COLOR !== undefined ||
  Boolean(process.stdout.isTTY) ||
  process.env.NODE_ENV === 'test' ||
  Boolean(process.env.npm_lifecycle_event);
const enabled = process.env.NO_COLOR === undefined && process.env.TERM !== 'dumb' && isOutputColorable;
const isTrueColor = enabled && (
  Boolean(process.env.COLORTERM) ||
  process.platform === 'darwin' ||
  process.env.TERM_PROGRAM === 'vscode' ||
  process.env.TERM_PROGRAM === 'Apple_Terminal' ||
  process.env.TERM_PROGRAM === 'iTerm.app' ||
  (process.env.TERM && process.env.TERM.includes('256color'))
);

const rgb = (r, g, b, fallback) => (text) => {
  if (!enabled) return text;
  if (isTrueColor) return `\x1b[38;2;${r};${g};${b}m${text}\x1b[0m`;
  return `\x1b[${fallback}m${text}\x1b[0m`;
};

const code = (value) => (text) => enabled ? `\x1b[${value}m${text}\x1b[0m` : text;

export const color = {
  brand: rgb(56, 189, 248, '36'),
  cyan: rgb(56, 189, 248, '36'),
  blue: rgb(96, 165, 250, '34'),
  green: rgb(52, 211, 153, '32'),
  emerald: rgb(16, 185, 129, '32'),
  yellow: rgb(251, 191, 36, '33'),
  red: rgb(248, 113, 113, '31'),
  dim: code('2'),
  white: rgb(248, 250, 252, '37'),
  bold: code('1'),
  italic: code('3'),
  badge: (text) => `${color.dim('[')}${color.cyan(text)}${color.dim(']')}`,
};

export function showCursor() {
  if (process.stdout.isTTY) {
    process.stdout.write('\x1b[?25h');
  }
}

export function hideCursor() {
  if (process.stdout.isTTY) {
    process.stdout.write('\x1b[?25l');
  }
}

export function mark(kind, text) {
  const icons = {
    success: color.green('✔'),
    error: color.red('✖'),
    info: color.cyan('›'),
    warn: color.yellow('▲'),
    download: color.blue('↓'),
    step: color.dim('↳'),
  };
  return `${icons[kind] ?? icons.info} ${text}`;
}

export function header() {
  console.log(`\n${color.brand(color.bold('◆ TrackCLI'))} ${color.dim(`v${VERSION} · audio extractor`)}\n`);
}

export function stripAnsi(text) {
  return String(text).replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '');
}

function isZeroWidthCodePoint(cp) {
  return (
    cp === 0x200d ||
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

function isWideCodePoint(cp) {
  return (
    cp >= 0x1100 && (
      cp <= 0x115f ||
      cp === 0x2329 || cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0x303e) ||
      (cp >= 0x3040 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff01 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1faff) ||
      (cp >= 0x20000 && cp <= 0x3fffd)
    )
  );
}

export function displayWidth(text) {
  const plain = stripAnsi(text);
  let width = 0;
  for (const ch of plain) {
    const cp = ch.codePointAt(0);
    if (cp === undefined || isZeroWidthCodePoint(cp)) continue;
    width += isWideCodePoint(cp) ? 2 : 1;
  }
  return width;
}

export function truncateAnsi(str, maxLen) {
  if (displayWidth(str) <= maxLen) return str;
  if (maxLen <= 1) return '…';

  const targetLen = maxLen - 1;
  let visible = 0;
  let out = '';
  const regex = /(\x1B\[[0-?]*[ -/]*[@-~])|([\s\S])/gu;
  let match;
  while ((match = regex.exec(str)) !== null) {
    if (match[1]) {
      out += match[1];
    } else {
      const ch = match[2];
      const cp = ch.codePointAt(0);
      const charWidth = cp === undefined || isZeroWidthCodePoint(cp) ? 0 : (isWideCodePoint(cp) ? 2 : 1);
      if (visible + charWidth <= targetLen) {
        out += ch;
        visible += charWidth;
      } else {
        break;
      }
    }
  }
  return out + '…\x1b[0m';
}

export function kvLines(rows) {
  const maxKeyWidth = rows.reduce((max, [key]) => Math.max(max, displayWidth(key)), 0);
  return rows.map(([key, value]) => {
    const pad = ' '.repeat(Math.max(0, maxKeyWidth - displayWidth(key)) + 2);
    return `  ${color.dim(`${key}${pad}`)}${value}`;
  });
}

export function card(title, lines) {
  const titleLine = color.bold(title);
  const content = [titleLine, ...lines];
  const maxLineLength = Math.max(...content.map(displayWidth));
  const termColumns = process.stdout.columns || 80;
  const maxWidth = Math.max(30, Math.min(termColumns - 2, 78));
  const width = Math.min(maxWidth, Math.max(24, maxLineLength + 4));
  const innerWidth = width - 4;

  const printRow = (rawLine) => {
    const line = truncateAnsi(rawLine, innerWidth);
    const visibleLength = displayWidth(line);
    const padding = Math.max(0, innerWidth - visibleLength);
    console.log(color.dim('│') + ` ${line}${' '.repeat(padding)} ` + color.dim('│'));
  };

  console.log(color.dim(`╭${'─'.repeat(width - 2)}╮`));
  printRow(titleLine);
  if (lines.length > 0) {
    console.log(color.dim(`├${'─'.repeat(width - 2)}┤`));
    for (const rawLine of lines) {
      printRow(rawLine);
    }
  }
  console.log(color.dim(`╰${'─'.repeat(width - 2)}╯`));
  return lines.length > 0 ? content.length + 3 : content.length + 2;
}

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export function createSpinner(initialText = '') {
  let frameIndex = 0;
  let currentText = initialText;
  let interval = null;
  const isTTY = Boolean(process.stdout.isTTY && !process.env.CI);

  const render = () => {
    if (!isTTY) return;
    const maxLen = Math.max(10, (process.stdout.columns || 80) - 4);
    const text = truncateAnsi(currentText, maxLen);
    const frame = color.cyan(SPINNER_FRAMES[frameIndex % SPINNER_FRAMES.length]);
    process.stdout.write(`\r\x1b[2K${frame} ${text}`);
    frameIndex++;
  };

  const start = (text) => {
    if (text) currentText = text;
    if (interval) clearInterval(interval);
    if (isTTY) {
      hideCursor();
      render();
      interval = setInterval(render, 80);
    }
    return spinner;
  };

  const stop = () => {
    if (interval) {
      clearInterval(interval);
      interval = null;
    }
    if (isTTY) {
      process.stdout.write('\r\x1b[2K');
      showCursor();
    }
    return spinner;
  };

  const succeed = (msg) => {
    stop();
    if (msg || currentText) console.log(mark('success', msg || currentText));
    return spinner;
  };

  const fail = (msg) => {
    stop();
    if (msg || currentText) console.log(mark('error', msg || currentText));
    return spinner;
  };

  const update = (text) => {
    currentText = text;
    if (isTTY && interval) render();
    return spinner;
  };

  const log = (message, isError = false) => {
    if (isTTY && interval) {
      process.stdout.write('\r\x1b[2K');
    }
    if (isError) console.error(message);
    else console.log(message);
    if (isTTY && interval) {
      render();
    }
    return spinner;
  };

  const spinner = {
    start,
    stop,
    succeed,
    fail,
    update,
    log,
    get text() { return currentText; },
    set text(val) { update(val); },
  };

  if (initialText) start();
  return spinner;
}

let lastProgressTime = 0;
let progressStatusInterval = null;
let progressStatusFrame = 0;
let progressStatusText = '';
let progressStatusLabel = '';

function stopProgressStatus() {
  if (progressStatusInterval) {
    clearInterval(progressStatusInterval);
    progressStatusInterval = null;
  }
}

export function progress(percent, stats = {}) {
  stopProgressStatus();
  const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
  const termColumns = process.stdout.columns || 80;
  const blocks = termColumns < 60 ? 10 : termColumns < 90 ? 14 : 18;
  const filled = Math.round((safePercent / 100) * blocks);
  const empty = Math.max(0, blocks - filled);
  const bar = `${color.cyan('━'.repeat(filled))}${color.dim('─'.repeat(empty))}`;

  const details = typeof stats === 'string' ? { label: stats } : stats;
  const percentStr = `${safePercent.toFixed(1).padStart(5, ' ')}%`;
  const size = details.size ? ` ${color.dim('·')} ${color.dim(details.size)}` : '';
  const speed = details.speed ? ` ${color.dim('·')} ${color.dim(details.speed)}` : '';
  const eta = details.eta ? ` ${color.dim('·')} ${color.dim(`ETA ${details.eta}`)}` : '';
  const label = details.label ? ` ${color.dim('·')} ${details.label}` : '';

  const line = `  ${bar} ${color.bold(color.cyan(percentStr))}${size}${speed}${eta}${label}`;
  const truncated = truncateAnsi(line, termColumns - 2);

  if (process.stdout.isTTY) {
    const now = Date.now();
    if (safePercent >= 100 || now - lastProgressTime >= 40) {
      lastProgressTime = now;
      hideCursor();
      process.stdout.write(`\r\x1b[2K${truncated}`);
    }
  } else {
    // Only print in intervals of ~25% in non-interactive terminals
  }
}

function renderProgressStatus() {
  if (!process.stdout.isTTY) return;
  const termColumns = process.stdout.columns || 80;
  const frame = color.cyan(SPINNER_FRAMES[progressStatusFrame % SPINNER_FRAMES.length]);
  const suffix = progressStatusLabel ? ` ${color.dim('·')} ${color.dim(progressStatusLabel)}` : '';
  const line = `  ${frame} ${color.bold(progressStatusText)}${suffix}`;
  const truncated = truncateAnsi(line, termColumns - 2);
  hideCursor();
  process.stdout.write(`\r\x1b[2K${truncated}`);
  progressStatusFrame++;
}

export function progressStatus(statusText, label = '') {
  if (!process.stdout.isTTY || process.env.CI) return;
  progressStatusText = statusText;
  progressStatusLabel = label;
  renderProgressStatus();
  if (!progressStatusInterval) {
    progressStatusInterval = setInterval(renderProgressStatus, 80);
    progressStatusInterval.unref?.();
  }
}

export function endProgress() {
  stopProgressStatus();
  if (process.stdout.isTTY) {
    process.stdout.write('\r\x1b[2K');
    showCursor();
  }
}

export async function selectItemInteractive(
  items,
  formatLabel = (item) => item.title || String(item),
  askFallback = null,
  { title = '', clearOnSelect = false } = {}
) {
  if (!items.length) return null;

  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    if (title) console.log(title);
    items.forEach((item, idx) => {
      console.log(`  ${color.cyan(`${idx + 1}.`)} ${formatLabel(item)}`);
    });
    console.log(`  ${color.cyan('0.')} ${color.dim('Cancel')}\n`);
    if (askFallback) {
      const answer = await askFallback(`Select an option [1-${items.length}/0]`, '1');
      const idx = parseInt(answer, 10) - 1;
      if (idx >= 0 && idx < items.length) return items[idx];
    }
    return null;
  }

  let selectedIndex = 0;
  hideCursor();

  const titleLines = title ? title.split('\n').length : 0;
  const showNumbers = items.length <= 9;
  const styleSelectedLabel = (raw) => {
    const firstAnsi = raw.indexOf('\x1b[');
    if (firstAnsi === -1) return color.bold(color.cyan(raw));
    if (firstAnsi === 0) return color.bold(raw);
    return `${color.bold(color.cyan(raw.slice(0, firstAnsi)))}${raw.slice(firstAnsi)}`;
  };
  const render = () => {
    const termColumns = process.stdout.columns || 80;
    const prefixWidth = showNumbers ? 5 : 2;
    const maxLabelLen = Math.max(12, termColumns - prefixWidth - 4);
    let text = title ? `${title}\n` : '';
    items.forEach((item, idx) => {
      const isSelected = idx === selectedIndex;
      const pointer = isSelected ? color.cyan('❯ ') : '  ';
      const numPrefix = showNumbers
        ? (isSelected ? `${color.cyan(`${idx + 1}.`)} ` : `${color.dim(`${idx + 1}.`)} `)
        : '';
      const rawLabel = formatLabel(item, isSelected);
      const safeLabel = truncateAnsi(rawLabel, maxLabelLen);
      const label = isSelected ? styleSelectedLabel(safeLabel) : safeLabel;
      text += `${pointer}${numPrefix}${label}\n`;
    });
    const jumpHint = showNumbers ? ` ${color.dim(`1-${items.length} jump ·`)}` : '';
    text += `\n  ${color.dim('↑/↓ navigate ·')}${jumpHint} ${color.bold('Enter')} ${color.dim('select ·')} ${color.bold('Esc')} ${color.dim('cancel')}\n`;
    return text;
  };

  process.stdout.write(render());
  const linesToClear = items.length + 2 + titleLines;

  const clearLines = () => {
    for (let i = 0; i < linesToClear; i++) {
      process.stdout.write('\x1b[1A\x1b[2K');
    }
  };

  return new Promise((resolve) => {
    const onData = (data) => {
      const key = data.toString();

      if (key === '\u0003') {
        if (clearOnSelect) clearLines();
        cleanup();
        process.exit(130);
      }
      if (key === '\u001b' || key === 'q' || key === 'Q') {
        if (clearOnSelect) clearLines();
        cleanup();
        resolve(null);
        return;
      }
      if (key === '\r' || key === '\n') {
        if (clearOnSelect) clearLines();
        cleanup();
        resolve(items[selectedIndex]);
        return;
      }
      if (key === '\u001b[A' || key === 'k') {
        selectedIndex = (selectedIndex - 1 + items.length) % items.length;
        clearLines();
        process.stdout.write(render());
        return;
      }
      if (key === '\u001b[B' || key === 'j') {
        selectedIndex = (selectedIndex + 1) % items.length;
        clearLines();
        process.stdout.write(render());
        return;
      }
      const num = parseInt(key, 10);
      if (!isNaN(num) && num >= 1 && num <= items.length) {
        selectedIndex = num - 1;
        if (clearOnSelect) clearLines();
        cleanup();
        resolve(items[selectedIndex]);
        return;
      }
      if (key === '0') {
        if (clearOnSelect) clearLines();
        cleanup();
        resolve(null);
        return;
      }
    };

    const cleanup = () => {
      process.stdin.removeListener('data', onData);
      try {
        process.stdin.setRawMode(false);
        process.stdin.pause();
      } catch {}
      showCursor();
    };

    try {
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.on('data', onData);
    } catch {
      showCursor();
      resolve(items[0]);
    }
  });
}

process.once('exit', () => {
  showCursor();
});
