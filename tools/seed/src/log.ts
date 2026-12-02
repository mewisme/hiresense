/** Human-friendly stderr logging for seed commands. */

export type LogLevel = 'info' | 'ok' | 'skip' | 'fail' | 'wait' | 'warn' | 'debug';

const TAG: Record<LogLevel, string> = {
  info: 'INFO',
  ok: ' OK ',
  skip: 'SKIP',
  fail: 'FAIL',
  wait: 'WAIT',
  warn: 'WARN',
  debug: 'DBG ',
};

let verbose = false;

/** Enable step-by-step logging (`vlog`). */
export function setVerbose(on: boolean): void {
  verbose = on;
}

export function isVerbose(): boolean {
  return verbose;
}

/** Detailed per-step line; printed (and mirrored to the log file) only with --verbose. */
export function vlog(message: string | (() => string)): void {
  if (verbose) log('debug', typeof message === 'function' ? message() : message);
}

let sink: ((text: string) => void) | null = null;

/** Mirror everything written to stderr into a log file (null to stop). */
export function setLogSink(fn: ((text: string) => void) | null): void {
  sink = fn;
}

function emit(text: string): void {
  process.stderr.write(text);
  sink?.(text);
}

function stamp(): string {
  return new Date().toISOString().slice(11, 19); // HH:mm:ss
}

function truncate(value: string, max = 72): string {
  const one = value.replace(/\s+/g, ' ').trim();
  return one.length <= max ? one : `${one.slice(0, max - 1)}…`;
}

export function log(level: LogLevel, message: string): void {
  emit(`[${stamp()}] ${TAG[level]}  ${message}\n`);
}

export function logBlank(): void {
  emit('\n');
}

export function logBanner(title: string, lines: string[]): void {
  logBlank();
  emit(`── ${title} ${'─'.repeat(Math.max(0, 48 - title.length))}\n`);
  for (const line of lines) emit(`   ${line}\n`);
  emit(`${'─'.repeat(52)}\n`);
}

export function logProgress(stats: {
  crawled: number;
  skipped: number;
  failed: number;
  page?: number;
}): void {
  const page = stats.page != null ? `  page=${stats.page}` : '';
  log(
    'info',
    `progress  crawled=${stats.crawled}  skipped=${stats.skipped}  failed=${stats.failed}${page}`,
  );
}

export function formatJobLine(id: string, title: string, company?: string): string {
  const head = `#${id}  ${truncate(title, 48)}`;
  return company ? `${head}  ·  ${truncate(company, 28)}` : head;
}

export function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)}s`;
}

function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function startSeedProgress(label: string, total: number) {
  const startedAt = performance.now();
  let completed = 0;
  let current = 'Preparing database';

  function print(level: LogLevel = 'info') {
    const elapsed = performance.now() - startedAt;
    const percent = total === 0 ? 100 : (completed / total) * 100;
    const eta = completed > 0 ? formatDuration((elapsed / completed) * (total - completed)) : '--';
    log(
      level,
      `${label} ${completed}/${total} (${percent.toFixed(1)}%)` +
        ` elapsed=${formatDuration(elapsed)} eta=${eta} | ${current}`,
    );
  }

  print();
  const timer = setInterval(print, 5000);
  timer.unref();

  return {
    current(detail: string) {
      current = detail;
    },
    advance(count = 1) {
      const previous = completed;
      completed += count;
      if (previous === 0 || Math.floor(previous / 100) !== Math.floor(completed / 100)) print();
    },
    finish() {
      clearInterval(timer);
      current = 'Completed';
      print('ok');
    },
    stop() {
      clearInterval(timer);
    },
  };
}
