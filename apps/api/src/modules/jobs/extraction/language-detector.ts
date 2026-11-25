/**
 * Document language classifier shared by job extraction.
 * Port of the former apps/ai parsers/resume_intelligence.py detect_resume_language.
 */

// Vietnamese markers are written with diacritics for readability but matched
// accent-insensitively (see `foldVietnamese`), so unaccented text still matches.
const VIETNAMESE_MARKERS = [
  'kinh nghiệm',
  'học vấn',
  'kỹ năng',
  'công ty',
  'dự án',
  'chứng chỉ',
  'hiện tại',
  'tốt nghiệp',
  'yêu cầu',
  'bắt buộc',
  'ưu tiên',
  'trách nhiệm',
  'mô tả công việc',
  'tối thiểu',
  'làm việc',
  'mục tiêu',
  'ngôn ngữ',
  'nhân viên',
  'trưởng phòng',
  'đại học',
  'xây dựng',
  'phát triển',
  'quản lý',
  'lập trình',
  'sử dụng',
  'thực tập',
  'tối ưu',
  'thông tin cá nhân',
  'công nghệ thông tin',
  'số điện thoại',
  'địa chỉ',
  'ngày sinh',
];
const ENGLISH_MARKERS = [
  'experience',
  'education',
  'skill',
  'skills',
  'company',
  'project',
  'projects',
  'certification',
  'certifications',
  'present',
  'graduation',
  'graduated',
  'developer',
  'engineer',
  'requirements',
  'required',
  'preferred',
  'responsibilities',
  'job description',
  'minimum',
  'must have',
  'nice to have',
  'summary',
  'objective',
  'bachelor',
  'university',
  'built',
  'developed',
  'managed',
  'designed',
  'implemented',
  'years',
];
const VIETNAMESE_CHARS = new Set(
  'ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ',
);
// Below this many alphabetic letters there is not enough text to judge.
const MIN_LANGUAGE_LETTERS = 30;
// Marker hits (diacritic evidence included) each side needs to be reported.
const MIN_LANGUAGE_EVIDENCE = 2;
// The weaker language must hold at least this share of the combined evidence
// before the document is reported as "mixed" instead of the dominant language.
const MIXED_MIN_SHARE = 0.25;

const WORD = '[\\p{L}\\p{N}_]';

export type DetectedLanguage = 'vi' | 'en' | 'mixed';

function normalizeText(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
}

function foldVietnamese(value: string): string {
  return value
    .replaceAll('đ', 'd')
    .replaceAll('Đ', 'D')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .normalize('NFC');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function compileMarkers(markers: string[], fold: boolean): RegExp {
  const phrases = [
    ...new Set(
      markers.map((marker) =>
        escapeRegExp(fold ? foldVietnamese(marker.toLowerCase()) : marker),
      ),
    ),
  ].sort((a, b) => b.length - a.length);
  return new RegExp(`(?<!${WORD})(?:${phrases.join('|')})(?!${WORD})`, 'gu');
}

const VIETNAMESE_MARKER_PATTERN = compileMarkers(VIETNAMESE_MARKERS, true);
const ENGLISH_MARKER_PATTERN = compileMarkers(ENGLISH_MARKERS, false);

/**
 * Classify the document language as "vi", "en", "mixed" or null.
 *
 * Evidence per language is the number of distinct whole-word markers, plus for
 * Vietnamese the density of diacritic letters. A few accented characters (for
 * example in a proper name) never count by themselves, and Vietnamese markers
 * match with or without diacritics. "mixed" requires substantial independent
 * evidence for both languages.
 */
export function detectDocumentLanguage(text: string): DetectedLanguage | null {
  const normalized = normalizeText(text);
  const letters = (normalized.match(/\p{L}/gu) ?? []).length;
  if (letters < MIN_LANGUAGE_LETTERS) return null;

  let viScore = new Set(
    foldVietnamese(normalized).match(VIETNAMESE_MARKER_PATTERN) ?? [],
  ).size;
  const enScore = new Set(normalized.match(ENGLISH_MARKER_PATTERN) ?? []).size;

  let diacriticLetters = 0;
  for (const char of normalized)
    if (VIETNAMESE_CHARS.has(char)) diacriticLetters += 1;
  const diacriticRatio = diacriticLetters / letters;
  if (diacriticRatio >= 0.05) viScore += 3;
  else if (diacriticRatio >= 0.02 && diacriticLetters >= 5) viScore += 1;

  const viEnough = viScore >= MIN_LANGUAGE_EVIDENCE;
  const enEnough = enScore >= MIN_LANGUAGE_EVIDENCE;
  if (viEnough && enEnough) {
    if (Math.min(viScore, enScore) / (viScore + enScore) >= MIXED_MIN_SHARE)
      return 'mixed';
    return viScore > enScore ? 'vi' : 'en';
  }
  if (viEnough) return 'vi';
  if (enEnough) return 'en';
  return null;
}
