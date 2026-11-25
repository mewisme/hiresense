/**
 * Generates the email-safe design tokens (hex + px) from the website theme.
 *
 *   node scripts/generate-email-theme.mjs          write the artifact
 *   node scripts/generate-email-theme.mjs --check  exit 1 when it drifted
 *
 * Source of truth: packages/ui/src/styles/globals.css (:root, .dark, @theme)
 * and the Tailwind default spacing scale. Only the grammar the theme uses is
 * supported; anything else fails with the offending token name.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { linearRgbToHex, oklchToLinearRgb } from './theme-colors.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSS_PATH = path.join(root, 'packages/ui/src/styles/globals.css');
const OUTPUT_PATH = path.join(
  root,
  'apps/api/src/infrastructure/email/theme/email-tokens.generated.ts',
);

const SIMPLE_TOKENS = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'surface-2',
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'border',
  'primary',
  'primary-foreground',
  'primary-soft',
  'primary-soft-foreground',
];
const SEMANTIC_ROLES = ['success', 'info', 'warning', 'destructive'];
const TOKEN_NAMES = [
  ...SIMPLE_TOKENS,
  ...SEMANTIC_ROLES.flatMap((role) => [role, `${role}-foreground`, `${role}-soft`, `${role}-text`]),
];
const SPACING_STEPS = [1, 2, 3, 4, 5, 6, 8, 10, 12];
const RADIUS_SCALE = ['sm', 'md', 'lg'];
const REM_PX = 16;

const camel = (name) => name.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());

/** Extract the body of the first top-level `selector {` block. */
function block(css, selector) {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Missing CSS block: ${selector}`);
  const end = css.indexOf('\n}', start);
  if (end < 0) throw new Error(`Unterminated CSS block: ${selector}`);
  return css.slice(start, end);
}

function declarations(body) {
  const map = {};
  for (const m of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    map[m[1]] = m[2].replace(/\s+/g, ' ').trim();
  }
  return map;
}

/** Resolve one token to `#rrggbb`. */
function resolveColor(vars, name, trail = []) {
  if (trail.includes(name)) {
    throw new Error(`Alias cycle: ${[...trail, name].join(' -> ')}`);
  }
  const value = vars[name];
  if (value === undefined) throw new Error(`Missing token: --${name}`);
  const alias = /^var\(--([\w-]+)\)$/.exec(value);
  if (alias) return resolveColor(vars, alias[1], [...trail, name]);
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return value.toLowerCase();
  const ok = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(value);
  if (ok) return linearRgbToHex(oklchToLinearRgb(+ok[1], +ok[2], +ok[3]));
  throw new Error(`Unsupported colour format for --${name}: ${value}`);
}

/** Convert `0.625rem` / `10px` to px. */
function lengthToPx(name, value) {
  const m = /^([\d.]+)(rem|px)$/.exec(value);
  if (!m) throw new Error(`Unsupported length for ${name}: ${value}`);
  return m[2] === 'rem' ? +m[1] * REM_PX : +m[1];
}

function round(n) {
  return Math.round(n * 100) / 100;
}

function resolveRadius(rootVars, themeVars) {
  const base = lengthToPx('--radius', rootVars.radius ?? '');
  const out = {};
  for (const step of RADIUS_SCALE) {
    const value = themeVars[`radius-${step}`];
    if (value === undefined) throw new Error(`Missing token: --radius-${step}`);
    if (value === 'var(--radius)') {
      out[step] = round(base);
      continue;
    }
    const m = /^calc\(var\(--radius\) \* ([\d.]+)\)$/.exec(value);
    if (!m) throw new Error(`Unsupported radius for --radius-${step}: ${value}`);
    out[step] = round(base * +m[1]);
  }
  return out;
}

function resolveSpacing(rootVars, tailwindThemeText) {
  const declared = rootVars.spacing ?? /--spacing:\s*([^;]+);/.exec(tailwindThemeText)?.[1];
  if (!declared) throw new Error('Missing token: --spacing');
  const unit = lengthToPx('--spacing', declared.trim());
  const out = {};
  for (const step of SPACING_STEPS) out[step] = round(unit * step);
  return out;
}

async function format(source) {
  const require = createRequire(path.join(root, 'apps/api/package.json'));
  const prettier = require('prettier');
  const config = (await prettier.resolveConfig(OUTPUT_PATH)) ?? {};
  return prettier.format(source, { ...config, filepath: OUTPUT_PATH });
}

/**
 * @param {string} cssText website theme CSS
 * @param {string} tailwindThemeText Tailwind default theme CSS (spacing)
 * @returns {Promise<string>} formatted TypeScript source
 */
export async function generateEmailTheme(cssText, tailwindThemeText) {
  const rootVars = declarations(block(cssText, ':root'));
  const darkVars = { ...rootVars, ...declarations(block(cssText, '.dark')) };
  const themeVars = declarations(block(cssText, '@theme inline'));

  const palette = (vars) =>
    Object.fromEntries(TOKEN_NAMES.map((name) => [camel(name), resolveColor(vars, name)]));
  const tokens = {
    light: palette(rootVars),
    dark: palette(darkVars),
    spacing: resolveSpacing(rootVars, tailwindThemeText),
    radius: resolveRadius(rootVars, themeVars),
  };

  const source = [
    '/**',
    ' * GENERATED FILE - DO NOT EDIT.',
    ' * Generator: scripts/generate-email-theme.mjs (pnpm emails:theme)',
    ' * Source: packages/ui/src/styles/globals.css',
    ' * Colours are sRGB hex, lengths are px. Email clients cannot resolve',
    ' * OKLCH, CSS variables or rem.',
    ' */',
    `export const emailTokens = ${JSON.stringify(tokens)} as const;`,
    '',
  ].join('\n');
  return format(source);
}

function readInputs() {
  const cssText = fs.readFileSync(CSS_PATH, 'utf8');
  const require = createRequire(path.join(root, 'apps/web/package.json'));
  const tailwindThemeText = fs.readFileSync(require.resolve('tailwindcss/theme.css'), 'utf8');
  return { cssText, tailwindThemeText };
}

async function main() {
  const { cssText, tailwindThemeText } = readInputs();
  const expected = (await generateEmailTheme(cssText, tailwindThemeText)).replace(/\r\n/g, '\n');
  if (process.argv.includes('--check')) {
    const actual = fs.existsSync(OUTPUT_PATH)
      ? fs.readFileSync(OUTPUT_PATH, 'utf8').replace(/\r\n/g, '\n')
      : null;
    if (actual !== expected) {
      console.error('Email theme tokens are stale. Run `pnpm emails:theme` and commit the result.');
      process.exit(1);
    }
    console.log('Email theme tokens are up to date.');
    return;
  }
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, expected);
  console.log(`Wrote ${path.relative(root, OUTPUT_PATH)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

export { TOKEN_NAMES, OUTPUT_PATH, CSS_PATH, readInputs };
