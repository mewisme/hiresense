/** Splits multi-line text into trimmed, non-empty lines. */
export function splitLines(text: string | null | undefined): string[] {
  if (!text) {
    return [];
  }
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** Joins lines with newlines; `null` when there is nothing to join. */
export function joinLines(
  lines: readonly string[] | null | undefined,
): string | null {
  if (!lines || lines.length === 0) {
    return null;
  }
  return lines.join('\n');
}
