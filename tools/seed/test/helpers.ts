import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fixtureDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/topcv');

export function fixture(name: string): string {
  return fs.readFileSync(path.join(fixtureDir, name), 'utf8');
}

export const JOB_URL = 'https://www.topcv.vn/viec-lam/truong-nhom-ban-hang-truc-tiep/2271064.html';
export const COMPANY_URL = 'https://www.topcv.vn/cong-ty/cong-ty-tnhh-yakult-vn/245613.html';
