import fs from 'node:fs';
import path from 'node:path';

/**
 * Append-only JSONL key/value store: `{"k":key,"v":value}` per line, last write wins.
 * The in-memory map is updated synchronously; disk appends are serialized.
 */
export class JsonlStore<V> {
  private readonly map = new Map<string, V>();
  private chain: Promise<void> = Promise.resolve();
  private failure: unknown = null;

  private constructor(private readonly file: string) {}

  static async open<V>(file: string): Promise<JsonlStore<V>> {
    const store = new JsonlStore<V>(file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let lineCount = 0;
    if (fs.existsSync(file)) {
      const text = fs.readFileSync(file, 'utf8');
      const lines = text.split('\n');
      const tail = lines[lines.length - 1]!;
      let tailValid = true;
      lines.forEach((line, index) => {
        if (!line.trim()) return;
        try {
          const parsed = JSON.parse(line) as { k?: unknown; v?: V };
          if (typeof parsed.k !== 'string') throw new Error('bad record');
          store.map.set(parsed.k, parsed.v as V);
          lineCount += 1;
        } catch {
          // Corrupt or torn line: ignore.
          if (index === lines.length - 1) tailValid = false;
        }
      });
      if (tail.trim() !== '') {
        // The file does not end with a newline: either a complete record that lost its
        // terminator or a torn write. Repair so the next append starts on a clean line.
        if (tailValid) fs.appendFileSync(file, '\n');
        else fs.truncateSync(file, Buffer.byteLength(text) - Buffer.byteLength(tail));
      }
    }
    if (lineCount > 2 * store.map.size + 1000) store.compact();
    return store;
  }

  private compact(): void {
    const tmp = `${this.file}.${process.pid}.tmp`;
    const body = [...this.map].map(([k, v]) => JSON.stringify({ k, v })).join('\n');
    fs.writeFileSync(tmp, body ? `${body}\n` : '', 'utf8');
    fs.renameSync(tmp, this.file);
  }

  get size(): number {
    return this.map.size;
  }

  get(key: string): V | undefined {
    return this.map.get(key);
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  values(): IterableIterator<V> {
    return this.map.values();
  }

  entries(): IterableIterator<[string, V]> {
    return this.map.entries();
  }

  set(key: string, value: V): void {
    this.map.set(key, value);
    const line = `${JSON.stringify({ k: key, v: value })}\n`;
    this.chain = this.chain
      .then(() => fs.promises.appendFile(this.file, line, 'utf8'))
      .catch((err) => {
        this.failure ??= err;
      });
  }

  async flush(): Promise<void> {
    await this.chain;
    if (this.failure) {
      const err = this.failure;
      this.failure = null;
      throw err;
    }
  }
}

/**
 * Single-run lock: `<dir>/.lock` holds the PID of the running crawl. A stale lock
 * (process gone) is replaced. Returns a release function.
 */
export function acquireRunLock(dir: string): () => void {
  fs.mkdirSync(dir, { recursive: true });
  const lockPath = path.join(dir, '.lock');
  const create = (): number => {
    const fd = fs.openSync(lockPath, 'wx');
    fs.writeSync(fd, String(process.pid));
    fs.closeSync(fd);
    return process.pid;
  };
  try {
    create();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    const pid = Number(fs.readFileSync(lockPath, 'utf8').trim());
    let alive = true;
    if (Number.isInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
      } catch (killErr) {
        if ((killErr as NodeJS.ErrnoException).code === 'ESRCH') alive = false;
      }
    } else {
      alive = false;
    }
    if (alive) throw new Error(`Another crawl is running (pid ${pid})`);
    fs.rmSync(lockPath, { force: true });
    create();
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    fs.rmSync(lockPath, { force: true });
  };
}
