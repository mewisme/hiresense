/**
 * Pure dictionary matcher shared by resume and job extraction.
 * Port of the former apps/ai parsers/skill_dictionary.py.
 */
export interface SkillDictionaryEntry {
  id: string;
  name: string;
  normalizedName: string;
  /** Soft (interpersonal) skill; jobs list these apart from requirements. */
  isSoft?: boolean;
}

export interface SkillAliasEntry {
  skillId: string;
  alias: string;
}

export interface SkillDictionaryMatch {
  skillId: string;
  matchedText: string;
  evidenceText: string;
  confidence: number;
}

// Python str.splitlines() separators.
// eslint-disable-next-line no-control-regex -- intentional \x1c-\x1e separators
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/;
const WORD = '[\\p{L}\\p{N}_]';

const NEGATION_PATTERNS = [
  /(?<!WORD)(?:no|not|never|without|zero|lack(?:ing)?|none|neither|nor)(?!WORD)/iu,
  /(?<!WORD)(?:don'?t|didn'?t|haven'?t|hasn'?t|won'?t|cannot|can'?t)\s+(?:have|use|know|work\s+with)(?!WORD)/iu,
  /(?<!WORD)(?:no|little\s+to\s+no|zero|lack\s+of)\s+experience\s+(?:in|with)?(?!WORD)/iu,
  /(?<!WORD)(?:not|never)\s+(?:used|worked\s+with|familiar\s+with)(?!WORD)/iu,
  /(?<!WORD)(?:không|chưa|chưa\s+từng|chưa\s+bao\s+giờ|không\s+biết|chưa\s+biết|không\s+rành|không\s+thạo)(?!WORD)/iu,
  /(?<!WORD)(?:không|chưa)\s+(?:có\s+)?kinh\s+nghiệm\s+(?:với|về)?(?!WORD)/iu,
  /(?<!WORD)(?:chưa\s+từng\s+làm\s+việc\s+với)(?!WORD)/iu,
].map((re) => withWord(re));

const NON_NEGATION_OVERRIDES = [
  /(?<!WORD)(?:not\s+only|not\s+just)(?!WORD)/iu,
  /(?<!WORD)(?:không\s+chỉ|không\s+những)(?!WORD)/iu,
].map((re) => withWord(re));

function withWord(re: RegExp): RegExp {
  return new RegExp(re.source.replaceAll('WORD', WORD), re.flags);
}

export function normalizeMatchText(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

export function buildSkillPattern(term: string): RegExp {
  const body = term.split(' ').filter(Boolean).map(escapeRegExp).join('\\s+');
  const first = term[0] ?? '';
  const last = term[term.length - 1] ?? '';
  const isWord = (ch: string) => /[\p{L}\p{N}_]/u.test(ch);
  const prefix = isWord(first) ? `(?<![\\p{L}\\p{N}_.])` : '';
  const suffix = isWord(last) ? `(?![\\p{L}\\p{N}_])` : '';
  return new RegExp(`${prefix}${body}${suffix}`, 'gu');
}

export function isNegatedMatch(text: string, start: number): boolean {
  const delimiters = [',', ';', '.', '!', '?', '\n'].map((d) =>
    text.lastIndexOf(d, start - 1),
  );
  let clauseStart = Math.max(0, ...delimiters.filter((d) => d !== -1));
  if (clauseStart > 0) clauseStart += 1;
  const prefix = text.slice(clauseStart, start).trim();
  if (NON_NEGATION_OVERRIDES.some((p) => p.test(prefix))) return false;
  return NEGATION_PATTERNS.some((p) => p.test(prefix));
}

export function truncateEvidence(value: string, maxLength = 500): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength - 3).trimEnd()}...`;
}

type Line = [raw: string, normalized: string];

function findFirstMatch(
  lines: Line[],
  term: string,
  allowNegated: boolean,
): string | null {
  const normalizedTerm = normalizeMatchText(term);
  if (!normalizedTerm) return null;
  const pattern = buildSkillPattern(normalizedTerm);
  for (const [raw, normalized] of lines) {
    for (const match of normalized.matchAll(pattern)) {
      if (allowNegated || !isNegatedMatch(normalized, match.index)) return raw;
    }
  }
  return null;
}

/**
 * Skills that can possibly match: those whose canonical term, or any of whose
 * alias terms, occurs as a plain substring of the normalized lines. The
 * literal term is a necessary condition of the skill pattern, so this only
 * drops skills that cannot match; boundaries, negation and evidence selection
 * stay with the matcher. Order and object identity of `skills` are preserved.
 */
export function selectDictionaryCandidates(
  normalizedLines: readonly string[],
  skills: readonly SkillDictionaryEntry[],
  aliases: readonly SkillAliasEntry[],
): SkillDictionaryEntry[] {
  const joined = normalizedLines.join('\n');
  if (!joined) return [];
  const aliasHits = new Set<string>();
  for (const alias of aliases) {
    const term = normalizeMatchText(alias.alias);
    if (term && joined.includes(term)) aliasHits.add(alias.skillId);
  }
  return skills.filter((skill) => {
    const term = normalizeMatchText(skill.normalizedName || skill.name);
    return (term && joined.includes(term)) || aliasHits.has(skill.id);
  });
}

export function extractSkillDictionaryMatches(
  text: string,
  skills: SkillDictionaryEntry[],
  aliases: SkillAliasEntry[],
  allowNegated = false,
): SkillDictionaryMatch[] {
  const lines: Line[] = text
    .split(LINE_BREAK)
    .filter((line) => line.trim())
    .map((line) => [line.trim(), normalizeMatchText(line)]);
  const aliasesBySkill = new Map<string, string[]>();
  for (const alias of aliases) {
    const list = aliasesBySkill.get(alias.skillId) ?? [];
    list.push(alias.alias);
    aliasesBySkill.set(alias.skillId, list);
  }

  const matches: SkillDictionaryMatch[] = [];
  const candidates = selectDictionaryCandidates(
    lines.map(([, normalized]) => normalized),
    skills,
    aliases,
  );
  for (const skill of candidates) {
    const canonical = findFirstMatch(
      lines,
      skill.normalizedName || skill.name,
      allowNegated,
    );
    if (canonical) {
      matches.push({
        skillId: skill.id,
        matchedText: skill.name,
        evidenceText: truncateEvidence(canonical),
        confidence: 1,
      });
      continue;
    }
    for (const alias of aliasesBySkill.get(skill.id) ?? []) {
      const evidence = findFirstMatch(lines, alias, allowNegated);
      if (!evidence) continue;
      matches.push({
        skillId: skill.id,
        matchedText: alias,
        evidenceText: truncateEvidence(evidence),
        confidence: 0.95,
      });
      break;
    }
  }
  return matches;
}
