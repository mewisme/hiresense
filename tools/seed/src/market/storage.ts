import fs from 'node:fs';
import path from 'node:path';

import { PATHS } from '../paths.js';

export function atomicWriteJson(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, filePath);
}

/**
 * Publish `tmp` at `file` without ever replacing an existing file: the target is
 * either complete or absent. Returns false when the target already existed.
 */
function publishIfAbsent(tmp: string, file: string): boolean {
  try {
    try {
      fs.linkSync(tmp, file);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EPERM' || code === 'ENOTSUP' || code === 'EXDEV') {
        fs.copyFileSync(tmp, file, fs.constants.COPYFILE_EXCL);
      } else {
        throw err;
      }
    }
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

export function writeBufferIfAbsent(file: string, data: Buffer): boolean {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  return publishIfAbsent(tmp, file);
}

export function writeJsonIfAbsent(file: string, value: unknown): boolean {
  return writeBufferIfAbsent(file, Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8'));
}

export function writeReport(report: unknown): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filePath = path.join(PATHS.reports, `${stamp}.json`);
  atomicWriteJson(filePath, report);
  return filePath;
}
