/**
 * Candidate skills for an LLM prompt. The model may only emit skills whose
 * matched text is quoted from the document, so a skill can be supported only
 * if its name or one of its aliases is visible in that document. Sending the
 * whole catalog (thousands of entries) buys nothing; this picks the entries
 * that can possibly be quoted.
 *
 * Matching is diacritic- and punctuation-insensitive and runs on tokens:
 *   tier 0: the name/alias appears as a contiguous token phrase;
 *   tier 1: every token of a multi-token name/alias appears somewhere in the
 *           document (reordered or split mentions, e.g. "SQL ... Server").
 */
import type {
  SkillAliasEntry,
  SkillDictionaryEntry,
} from './skill-dictionary-matcher';

export const DEFAULT_PROMPT_SKILL_LIMIT = 400;

const TOKEN = /[\p{L}\p{N}+#]+/gu;
const MARKS = /\p{M}/gu;

function tokenize(value: string): string[] {
  const folded = value
    .normalize('NFKD')
    .replace(MARKS, '')
    .toLowerCase()
    .replaceAll('đ', 'd');
  return folded.match(TOKEN) ?? [];
}

interface Term {
  tokens: readonly string[];
  phrase: string;
}

interface IndexedSkill {
  entry: SkillDictionaryEntry;
  terms: readonly Term[];
}

const indexCache = new WeakMap<
  readonly SkillDictionaryEntry[],
  { aliases: readonly SkillAliasEntry[]; index: IndexedSkill[] }
>();

function toTerm(value: string): Term | null {
  const tokens = tokenize(value);
  return tokens.length ? { tokens, phrase: ` ${tokens.join(' ')} ` } : null;
}

function indexSkills(
  skills: readonly SkillDictionaryEntry[],
  aliases: readonly SkillAliasEntry[],
): IndexedSkill[] {
  const cached = indexCache.get(skills);
  if (cached && cached.aliases === aliases) return cached.index;

  const aliasesBySkill = new Map<string, string[]>();
  for (const item of aliases) {
    const list = aliasesBySkill.get(item.skillId) ?? [];
    list.push(item.alias);
    aliasesBySkill.set(item.skillId, list);
  }
  const index = skills.map((entry) => ({
    entry,
    terms: [
      entry.normalizedName || entry.name,
      ...(aliasesBySkill.get(entry.id) ?? []),
    ]
      .map(toTerm)
      .filter((term): term is Term => term !== null),
  }));
  indexCache.set(skills, { aliases, index });
  return index;
}

export function selectPromptSkills(
  text: string,
  skills: readonly SkillDictionaryEntry[],
  aliases: readonly SkillAliasEntry[],
  limit = DEFAULT_PROMPT_SKILL_LIMIT,
): SkillDictionaryEntry[] {
  const documentTokens = tokenize(text);
  const present = new Set(documentTokens);
  const phrase = ` ${documentTokens.join(' ')} `;

  const ranked: { entry: SkillDictionaryEntry; tier: 0 | 1; size: number }[] =
    [];
  for (const { entry, terms } of indexSkills(skills, aliases)) {
    let best: { tier: 0 | 1; size: number } | null = null;
    for (const term of terms) {
      if (!term.tokens.every((token) => present.has(token))) continue;
      const tier = phrase.includes(term.phrase) ? 0 : 1;
      if (
        !best ||
        tier < best.tier ||
        (tier === best.tier && term.tokens.length > best.size)
      )
        best = { tier, size: term.tokens.length };
    }
    if (best) ranked.push({ entry, ...best });
  }

  return ranked
    .sort(
      (a, b) =>
        a.tier - b.tier ||
        b.size - a.size ||
        a.entry.normalizedName.localeCompare(b.entry.normalizedName),
    )
    .slice(0, limit)
    .map((item) => item.entry);
}
