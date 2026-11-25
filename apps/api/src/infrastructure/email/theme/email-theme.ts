import type { CSSProperties } from 'react';
import { emailTokens } from './email-tokens.generated';

/**
 * Email adaptation of the HireSense web theme. Colours always come from the
 * generated tokens (never redefined here); this file only adds the typography
 * and layout decisions that email clients require.
 */

type Palette = typeof emailTokens.light;
export type ColorToken = keyof Palette;
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'destructive';

export const emailTheme = {
  width: 600,
  font: {
    sans: "'Geist', Arial, Helvetica, sans-serif",
    // Times New Roman precedes Georgia because Georgia lacks some stacked Vietnamese glyphs.
    display: "'Source Serif 4', 'Times New Roman', Times, Georgia, serif",
  },
  type: {
    body: { size: 16, line: 24 },
    small: { size: 14, line: 21 },
    h1: { size: 28, line: 34 },
    h2: { size: 20, line: 26 },
  },
  space: emailTokens.spacing,
  radius: emailTokens.radius,
} as const;

/** Tokens that can be painted. Each gets a dark-mode class override. */
const BACKGROUNDS = [
  'background',
  'card',
  'surface2',
  'secondary',
  'primary',
  'primarySoft',
  'infoSoft',
  'successSoft',
  'warningSoft',
  'destructiveSoft',
] as const satisfies readonly ColorToken[];
const TEXT_COLORS = [
  'foreground',
  'mutedForeground',
  'secondaryForeground',
  'primary',
  'primaryForeground',
  'primarySoftForeground',
  'infoText',
  'successText',
  'warningText',
  'destructiveText',
] as const satisfies readonly ColorToken[];
const BORDER_COLORS = [
  'border',
  'mutedForeground',
  'primary',
  'info',
  'success',
  'warning',
  'destructive',
] as const satisfies readonly ColorToken[];

export type BackgroundToken = (typeof BACKGROUNDS)[number];
export type TextToken = (typeof TEXT_COLORS)[number];
export type BorderToken = (typeof BORDER_COLORS)[number];

export interface Paint {
  className: string;
  style: CSSProperties;
}

/** Inline light colour plus a class that the dark stylesheet can override. */
export function paint(spec: {
  bg?: BackgroundToken;
  fg?: TextToken;
  border?: BorderToken;
}): Paint {
  const light = emailTokens.light;
  const classes: string[] = [];
  const style: CSSProperties = {};
  if (spec.bg) {
    classes.push(`hs-bg-${spec.bg}`);
    style.backgroundColor = light[spec.bg];
  }
  if (spec.fg) {
    classes.push(`hs-fg-${spec.fg}`);
    style.color = light[spec.fg];
  }
  if (spec.border) {
    classes.push(`hs-bd-${spec.border}`);
    style.borderColor = light[spec.border];
  }
  return { className: classes.join(' '), style };
}

export function joinClasses(
  ...parts: Array<string | undefined>
): string | undefined {
  const joined = parts.filter(Boolean).join(' ');
  return joined || undefined;
}

function darkRules(prefix: string): string {
  const dark = emailTokens.dark;
  const rule = (cls: string, prop: string, token: ColorToken) =>
    `${prefix}.hs-${cls}-${token}{${prop}:${dark[token]} !important}`;
  return [
    ...BACKGROUNDS.map((t) => rule('bg', 'background-color', t)),
    ...TEXT_COLORS.map((t) => rule('fg', 'color', t)),
    ...BORDER_COLORS.map((t) => rule('bd', 'border-color', t)),
  ].join('\n');
}

/** Progressive enhancement: dark scheme + small-screen spacing. */
export const emailEnhancementCss = [
  'a{overflow-wrap:anywhere}',
  '@media (max-width:480px){.hs-pad-card{padding:20px 16px !important}.hs-pad-outer{padding:16px 12px !important}}',
  `@media (prefers-color-scheme:dark){\n${darkRules('')}\n}`,
  darkRules('[data-ogsc] '),
].join('\n');

export const toneStyles: Record<
  Tone,
  { bg: BackgroundToken; fg: TextToken; border: BorderToken }
> = {
  neutral: {
    bg: 'secondary',
    fg: 'secondaryForeground',
    border: 'mutedForeground',
  },
  info: { bg: 'infoSoft', fg: 'infoText', border: 'info' },
  success: { bg: 'successSoft', fg: 'successText', border: 'success' },
  warning: { bg: 'warningSoft', fg: 'warningText', border: 'warning' },
  destructive: {
    bg: 'destructiveSoft',
    fg: 'destructiveText',
    border: 'destructive',
  },
};

export const textBase: CSSProperties = {
  fontFamily: emailTheme.font.sans,
  overflowWrap: 'anywhere',
  wordBreak: 'break-word',
};
