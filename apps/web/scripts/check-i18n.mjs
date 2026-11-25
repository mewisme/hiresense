import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import ts from 'typescript';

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

// ---------------------------------------------------------------------------
// JSX untranslated literal scanner
// ---------------------------------------------------------------------------

const USER_FACING_ATTRS = new Set([
  'placeholder',
  'aria-label',
  'title',
  'description',
  'alt',
  'submitLabel',
]);

const LETTER_REGEX = /[a-zA-Z\u00C0-\u024F\u1EA0-\u1EF9]{2,}/;

async function collectTsxFiles(entryPath) {
  const resolved = path.resolve(entryPath);
  try {
    const fileStat = await stat(resolved);
    if (!fileStat.isDirectory()) {
      return resolved.endsWith('.tsx') ? [resolved] : [];
    }
  } catch {
    return [];
  }

  const entries = await readdir(resolved, { withFileTypes: true, recursive: true });
  const results = [];
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith('.tsx')) {
      const parentPath = entry.parentPath || resolved;
      results.push(path.join(parentPath, entry.name));
    }
  }
  return results.sort();
}

function scanSourceFile(filePath, content) {
  const sf = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const violations = [];

  function record(node, message) {
    const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    const relativePath = path.relative(process.cwd(), filePath);
    violations.push(`${relativePath}:${line + 1}:${character + 1}: ${message}`);
  }

  function visit(node) {
    if (node.kind === ts.SyntaxKind.JsxText) {
      const text = node.getText(sf).trim();
      if (LETTER_REGEX.test(text)) {
        record(node, `untranslated JSX text: "${text}"`);
      }
    } else if (ts.isJsxAttribute(node)) {
      const attrName = node.name.text;
      if (USER_FACING_ATTRS.has(attrName) && node.initializer) {
        if (
          ts.isStringLiteral(node.initializer) ||
          ts.isNoSubstitutionTemplateLiteral(node.initializer)
        ) {
          const val = node.initializer.text.trim();
          if (LETTER_REGEX.test(val)) {
            record(node.initializer, `untranslated attribute '${attrName}': "${val}"`);
          }
        } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
          const expr = node.initializer.expression;
          if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
            const val = expr.text.trim();
            if (LETTER_REGEX.test(val)) {
              record(expr, `untranslated attribute '${attrName}': "${val}"`);
            }
          }
        }
      }
    } else if (
      ts.isJsxExpression(node) &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
    ) {
      if (
        node.expression &&
        (ts.isStringLiteral(node.expression) || ts.isNoSubstitutionTemplateLiteral(node.expression))
      ) {
        const val = node.expression.text.trim();
        if (LETTER_REGEX.test(val)) {
          record(node.expression, `untranslated literal in JSX: "${val}"`);
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return violations;
}

const scanTargets =
  process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['src/features/public'];
const tsxFiles = (await Promise.all(scanTargets.map(collectTsxFiles))).flat();
const allViolations = [];

for (const file of tsxFiles) {
  const content = await readFile(file, 'utf8');
  const fileViolations = scanSourceFile(file, content);
  allViolations.push(...fileViolations);
}

if (allViolations.length) {
  console.error(
    `\ni18n JSX scan FAILED: found ${allViolations.length} untranslated JSX text/literal(s):`,
  );
  console.error(allViolations.join('\n'));
  process.exitCode = 1;
} else {
  console.log(
    `i18n JSX scan OK: ${tsxFiles.length} file(s) scanned (${scanTargets.join(', ')}), 0 untranslated JSX violations`,
  );
}
