#!/usr/bin/env node
// Downloads the PDFium shared library (bblanchon/pdfium-binaries) into vendor/pdfium.
// The service loads it at runtime (AI_PDFIUM_LIBRARY_PATH, next to the executable,
// ./vendor/pdfium/bin, then the system loader). Usage: node scripts/fetch-pdfium.mjs [--force]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'vendor', 'pdfium');

const platforms = {
  'win32-x64': { asset: 'pdfium-win-x64', library: 'bin/pdfium.dll' },
  'win32-arm64': { asset: 'pdfium-win-arm64', library: 'bin/pdfium.dll' },
  'linux-x64': { asset: 'pdfium-linux-x64', library: 'lib/libpdfium.so' },
  'linux-arm64': { asset: 'pdfium-linux-arm64', library: 'lib/libpdfium.so' },
  'darwin-x64': { asset: 'pdfium-mac-x64', library: 'lib/libpdfium.dylib' },
  'darwin-arm64': { asset: 'pdfium-mac-arm64', library: 'lib/libpdfium.dylib' },
};

const key = `${process.platform}-${process.arch}`;
const platform = platforms[key];
if (!platform) {
  console.error(`No PDFium build for ${key}`);
  process.exit(1);
}

const library = join(target, platform.library);
if (existsSync(library) && !process.argv.includes('--force')) {
  console.log(`PDFium already present: ${library}`);
  process.exit(0);
}

const url = `https://github.com/bblanchon/pdfium-binaries/releases/latest/download/${platform.asset}.tgz`;
console.log(`Downloading ${url}`);
const response = await fetch(url);
if (!response.ok) {
  console.error(`Download failed: HTTP ${response.status}`);
  process.exit(1);
}
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
const archive = join(target, 'pdfium.tgz');
writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
execFileSync('tar', ['-xzf', archive, '-C', target], { stdio: 'inherit' });
rmSync(archive);
if (!existsSync(library)) {
  console.error(`Archive did not contain ${platform.library}`);
  process.exit(1);
}
console.log(`PDFium ready: ${library}`);
