import fs from 'node:fs';
const css = fs.readFileSync('packages/ui/src/styles/globals.css', 'utf8');
const block = (sel) => {
  const i = css.indexOf(sel + ' {');
  const j = css.indexOf('\n}', i);
  return css.slice(i, j);
};
const parse = (b) => {
  const m = {};
  for (const x of b.matchAll(/--([\w-]+):\s*([^;]+);/g)) m[x[1]] = x[2].trim();
  return m;
};
import { oklchToLinearRgb as toRgb, relativeLuminance as lum } from './theme-colors.mjs';
let fail = 0;
for (const [name, sel] of [
  ['light', ':root'],
  ['dark', '.dark'],
]) {
  const t = { ...parse(block(':root')), ...(name === 'dark' ? parse(block('.dark')) : {}) };
  const get = (k, d = 0) => {
    let v = t[k];
    if (!v) throw new Error(k);
    const m = v.match(/var\(--([\w-]+)\)/);
    if (m) return get(m[1], d + 1);
    const o = v.match(/oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/);
    return toRgb(+o[1], +o[2], +o[3]);
  };
  const cr = (a, b) => {
    const x = lum(get(a)),
      y = lum(get(b));
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const text = [
    ['foreground', 'background'],
    ['foreground', 'card'],
    ['muted-foreground', 'background'],
    ['muted-foreground', 'card'],
    ['muted-foreground', 'muted'],
    ['card-foreground', 'popover'],
    ['primary-foreground', 'primary'],
    ['primary', 'background'],
    ['primary', 'card'],
    ['primary-soft-foreground', 'primary-soft'],
    ['primary', 'primary-soft'],
    ['secondary-foreground', 'secondary'],
    ['accent-foreground', 'accent'],
    ['sidebar-foreground', 'sidebar'],
    ['sidebar-accent-foreground', 'sidebar-accent'],
    ['sidebar-primary-foreground', 'sidebar-primary'],
    ['muted-foreground', 'sidebar'],
    ['destructive', 'background'],
    ['destructive', 'card'],
    ['destructive-foreground', 'destructive'],
  ];
  for (const r of ['success', 'info', 'warning', 'destructive', 'insight', 'highlight']) {
    text.push([r + '-text', r + '-soft'], [r + '-text', 'background'], [r + '-text', 'card']);
    if (r !== 'insight' && r !== 'highlight') text.push([r + '-foreground', r]);
  }
  const ui = [
    ['ring', 'background'],
    ['ring', 'card'],
    ['primary', 'card'],
    ['border', 'background'],
  ];
  console.log('== ' + name);
  for (const [a, b] of text) {
    const c = cr(a, b);
    const ok = c >= 4.5;
    if (!ok) fail++;
    console.log((ok ? 'ok  ' : 'FAIL') + ' text ' + a + ' / ' + b + ' ' + c.toFixed(2));
  }
  for (const [a, b] of ui.slice(0, 3)) {
    const c = cr(a, b);
    const ok = c >= 3;
    if (!ok) fail++;
    console.log((ok ? 'ok  ' : 'FAIL') + ' ui   ' + a + ' / ' + b + ' ' + c.toFixed(2));
  }
  console.log(
    'info   border/background ' + cr('border', 'background').toFixed(2) + ' (decorative)',
  );
  // charts vs card >=3
  for (let i = 1; i <= 6; i++) {
    const c = cr('chart-' + i, 'card');
    const ok = c >= 3;
    if (!ok)
      console.log(
        'note chart-' + i + ' / card ' + c.toFixed(2) + ' (<3:1; separate from fill via labels)',
      );
  }
}
console.log(fail ? fail + ' FAILURES' : 'ALL PASS');
process.exit(fail ? 1 : 0);
