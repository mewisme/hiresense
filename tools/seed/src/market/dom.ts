import { parseHTML } from 'linkedom';

export function parseHtml(html: string): Document {
  return parseHTML(html).document as unknown as Document;
}

const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'UL',
  'OL',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'TR',
]);
const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE']);

function collect(node: Node, out: string[]): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      out.push((child.nodeValue ?? '').replace(/\s+/g, ' '));
    } else if (child.nodeType === 1) {
      const el = child as Element;
      const tag = el.tagName.toUpperCase();
      if (SKIPPED_TAGS.has(tag)) continue;
      if (tag === 'BR') {
        out.push('\n');
        continue;
      }
      const block = BLOCK_TAGS.has(tag);
      if (block) out.push('\n');
      collect(el, out);
      if (block) out.push('\n');
    }
  }
}

/** Text of an element with line breaks at block boundaries; null when empty. */
export function blockText(el: Element | null): string | null {
  if (!el) return null;
  const parts: string[] = [];
  collect(el, parts);
  const text = parts
    .join('')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .trim();
  return text.length > 0 ? text : null;
}

/** Single-line collapsed text content, null when empty. */
export function inlineText(el: Element | null): string | null {
  if (!el) return null;
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 0 ? text : null;
}
