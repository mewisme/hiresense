import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { contrastRatio } from './theme-colors.mjs';
import { OUTPUT_PATH, generateEmailTheme, readInputs } from './generate-email-theme.mjs';

const { cssText, tailwindThemeText } = readInputs();

test('committed email tokens match the website theme', async () => {
  const expected = (await generateEmailTheme(cssText, tailwindThemeText)).replace(/\r\n/g, '\n');
  const actual = fs.readFileSync(OUTPUT_PATH, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(actual, expected, `stale ${OUTPUT_PATH}; run pnpm emails:theme`);
});

test('tokens are resolved hex and px values', async () => {
  const source = await generateEmailTheme(cssText, tailwindThemeText);
  const body = source.slice(source.indexOf('export const'));
  assert.doesNotMatch(body, /oklch|var\(|rem\b/);
  assert.match(source, /primary: '#007852'/);
  assert.match(source, /radius: \{ sm: 6, md: 8, lg: 10 \}/);
  assert.match(source, /'4': 16/);
});

test('missing tokens fail by name', async () => {
  const css = cssText.replace('--info-text: oklch(0.42 0.15 275);', '');
  await assert.rejects(generateEmailTheme(css, tailwindThemeText), /Missing token: --info-text/);
});

test('alias cycles fail instead of guessing a colour', async () => {
  const css = cssText
    .replace(
      '--primary-soft: oklch(0.955 0.04 165);',
      '--primary-soft: var(--primary-soft-foreground);',
    )
    .replace(
      '--primary-soft-foreground: oklch(0.38 0.1 165);',
      '--primary-soft-foreground: var(--primary-soft);',
    );
  await assert.rejects(generateEmailTheme(css, tailwindThemeText), /Alias cycle/);
});

test('unsupported colour formats fail by name', async () => {
  const css = cssText.replace(
    '--card: oklch(0.995 0.003 110);',
    '--card: color-mix(in oklch, red, blue);',
  );
  await assert.rejects(
    generateEmailTheme(css, tailwindThemeText),
    /Unsupported colour format for --card/,
  );
});

test('email text colour pairs meet WCAG AA after hex rounding', async () => {
  const source = await generateEmailTheme(cssText, tailwindThemeText);
  const literal = source.slice(source.indexOf('emailTokens = ') + 14, source.indexOf(' as const;'));
  const tokens = new Function('return ' + literal)();
  const pairs = [
    ['foreground', 'card'],
    ['foreground', 'background'],
    ['mutedForeground', 'card'],
    ['mutedForeground', 'background'],
    ['primary', 'card'],
    ['primaryForeground', 'primary'],
    ['secondaryForeground', 'secondary'],
    ['primarySoftForeground', 'primarySoft'],
    ...['success', 'info', 'warning', 'destructive'].flatMap((role) => [
      [`${role}Text`, `${role}Soft`],
      [`${role}Text`, 'card'],
    ]),
  ];
  const failures = [];
  for (const mode of ['light', 'dark']) {
    for (const [fg, bg] of pairs) {
      const ratio = contrastRatio(tokens[mode][fg], tokens[mode][bg]);
      if (ratio < 4.5) failures.push(`${mode} ${fg}/${bg} ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(failures, []);
});
