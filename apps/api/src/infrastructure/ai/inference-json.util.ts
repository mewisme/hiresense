import { parseTree, type Node, type ParseError } from 'jsonc-parser';

export class InferenceJsonError extends Error {
  constructor(
    readonly reason: 'INVALID_JSON' | 'DUPLICATE_KEY' | 'OBJECT_EXPECTED',
  ) {
    super(
      reason === 'DUPLICATE_KEY'
        ? 'JSON contains a duplicate object key'
        : reason === 'OBJECT_EXPECTED'
          ? 'A JSON object was expected'
          : 'Text is not valid JSON',
    );
    this.name = 'InferenceJsonError';
  }
}

function hasDuplicateKey(root: Node): boolean {
  const stack: Node[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as Node;
    if (node.type === 'object') {
      const seen = new Set<string>();
      for (const property of node.children ?? []) {
        const key = property.children?.[0]?.value as string | undefined;
        if (key === undefined) continue;
        if (seen.has(key)) return true;
        seen.add(key);
      }
    }
    for (const child of node.children ?? []) stack.push(child);
  }
  return false;
}

/**
 * Strict RFC 8259 parse: comments, trailing commas, empty input and duplicate
 * object keys are rejected (JSON.parse would silently keep the last value).
 */
export function parseStrictJson(text: string): unknown {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, {
    allowTrailingComma: false,
    disallowComments: true,
    allowEmptyContent: false,
  });
  if (!tree || errors.length > 0) throw new InferenceJsonError('INVALID_JSON');
  if (hasDuplicateKey(tree)) throw new InferenceJsonError('DUPLICATE_KEY');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new InferenceJsonError('INVALID_JSON');
  }
}

export function parseStrictJsonObject(text: string): Record<string, unknown> {
  const value = parseStrictJson(text);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new InferenceJsonError('OBJECT_EXPECTED');
  return value as Record<string, unknown>;
}

/**
 * Model output → JSON object. Tolerates a ```json fence or prose around the
 * outermost braces (as the Python extractor did) but never repairs content;
 * the extracted slice goes through the strict parser.
 */
export function extractJsonObjectFromResponse(
  raw: string,
): Record<string, unknown> {
  const text = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/.exec(text);
  let candidate = text;
  if (fenced) candidate = (fenced[1] ?? '').trim();
  else {
    const first = text.indexOf('{');
    const last = text.lastIndexOf('}');
    if (first !== -1 && last > first) candidate = text.slice(first, last + 1);
  }
  return parseStrictJsonObject(candidate);
}
