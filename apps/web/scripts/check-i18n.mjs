import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const localeFiles = {
  vi: path.resolve('src/i18n/messages/vi.json'),
  en: path.resolve('src/i18n/messages/en.json'),
};

function flattenMessages(value, prefix = '', output = new Map()) {
  if (typeof value === 'string') {
    if (!value.trim()) throw new Error(`Empty translation at ${prefix}`);
    output.set(prefix, 'string');
    return output;
  }
  if (!value || Array.isArray(value) || typeof value !== 'object') {
    throw new Error(`Invalid translation value at ${prefix || '<root>'}`);
  }
  for (const [key, child] of Object.entries(value)) {
    flattenMessages(child, prefix ? `${prefix}.${key}` : key, output);
  }
  return output;
}

async function loadCatalog(locale, file) {
  const content = await readFile(file, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    throw new Error(
      `${locale}: invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return flattenMessages(parsed);
}

const catalogs = new Map();
for (const [locale, file] of Object.entries(localeFiles))
  catalogs.set(locale, await loadCatalog(locale, file));

const referenceLocale = 'vi';
const reference = catalogs.get(referenceLocale);
if (!reference) throw new Error(`Missing reference locale: ${referenceLocale}`);

const failures = [];
for (const [locale, catalog] of catalogs) {
  if (locale === referenceLocale) continue;
  const missing = [...reference.keys()].filter((key) => !catalog.has(key));
  const extra = [...catalog.keys()].filter((key) => !reference.has(key));
  if (missing.length) failures.push(`${locale}: missing keys: ${missing.join(', ')}`);
  if (extra.length) failures.push(`${locale}: extra keys: ${extra.join(', ')}`);
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else {
  console.log(
    `i18n catalogs OK: ${reference.size} shared message keys (${[...catalogs.keys()].join(', ')})`,
  );
}
