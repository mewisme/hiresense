export const RESUME_NAME_MAX_LENGTH = 120;
export const RESUME_NAME_FALLBACK = 'CV';

// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS_GLOBAL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * A user-supplied or model-suggested name. Null when the value is not a
 * string, is blank, carries control characters or exceeds the length limit.
 */
export function normalizeResumeName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = collapseWhitespace(value);
  if (name.length === 0) return null;
  if (CONTROL_CHARACTERS.test(name)) return null;
  if (Array.from(name).length > RESUME_NAME_MAX_LENGTH) return null;
  return name;
}

/**
 * Temporary display name taken from the uploaded file: basename without a
 * trailing `.pdf`. It says nothing about the CV content.
 */
export function resumeNameFromFilename(originalFilename: string): string {
  const basename = originalFilename.split(/[\\/]/).pop() ?? '';
  const withoutExtension = basename.replace(/\.pdf$/i, '');
  const cleaned = collapseWhitespace(
    withoutExtension.replace(CONTROL_CHARACTERS_GLOBAL, ' '),
  );
  if (cleaned.length === 0) return RESUME_NAME_FALLBACK;
  return Array.from(cleaned).slice(0, RESUME_NAME_MAX_LENGTH).join('').trim();
}
