import {
  LayoutQuoteIndex,
  SourceOffsets,
  codePointLength,
  collapseSpaces,
  normalizeParserText,
  pyCasefold,
  pyRegExp,
  pyStrip,
  splitLines,
  stripChars,
  truncateCodePoints,
} from './source-text.util';

describe('source-text.util', () => {
  describe('SourceOffsets', () => {
    it('is the identity for BMP-only text', () => {
      const offsets = new SourceOffsets('Nguyễn Văn Á');
      expect(offsets.length).toBe(12);
      expect(offsets.toCodePoint(5)).toBe(5);
      expect(offsets.toUtf16(5)).toBe(5);
      expect(offsets.slice(0, 6)).toBe('Nguyễn');
    });

    it('maps UTF-16 indices to code points once per source', () => {
      const text = '😀 a😀b';
      const offsets = new SourceOffsets(text);
      expect(text.length).toBe(7);
      expect(offsets.length).toBe(5);
      expect(offsets.toCodePoint(0)).toBe(0);
      expect(offsets.toCodePoint(2)).toBe(1);
      expect(offsets.toCodePoint(4)).toBe(3);
      expect(offsets.toCodePoint(7)).toBe(5);
      expect(offsets.toUtf16(3)).toBe(4);
      expect(offsets.toUtf16(5)).toBe(7);
      expect(offsets.slice(3, 4)).toBe('😀');
      expect(offsets.slice(2, 5)).toBe('a😀b');
    });

    it('rejects out-of-range offsets', () => {
      const offsets = new SourceOffsets('a😀');
      expect(() => offsets.toUtf16(3)).toThrow(RangeError);
      expect(() => offsets.toCodePoint(4)).toThrow(RangeError);
      expect(() => offsets.toUtf16(-1)).toThrow(RangeError);
    });

    it('finds repeated Vietnamese quotes after an emoji in code points', () => {
      const source = '😀 Kỹ sư phần mềm\nKỹ sư phần mềm';
      const offsets = new SourceOffsets(source);
      const spans = offsets.findAll('Kỹ sư phần mềm');
      expect(spans).toHaveLength(2);
      // Python: source.find('Kỹ sư phần mềm') == 2, then rfind == 18.
      expect(spans.map((span) => [span.start, span.end])).toEqual([
        [2, 16],
        [17, 31],
      ]);
      for (const span of spans) {
        expect(offsets.slice(span.start, span.end)).toBe('Kỹ sư phần mềm');
      }
      // The UTF-16 offsets differ by exactly one unit from the code points.
      expect(spans[1].utf16Start).toBe(spans[1].start + 1);
      expect(offsets.find('Kỹ sư phần mềm', 3)?.start).toBe(17);
      expect(offsets.matchesAt('Kỹ sư phần mềm', 17, 31)).toBe(true);
      expect(offsets.matchesAt('Kỹ sư phần mềm', 18, 32)).toBe(false);
    });
  });

  describe('Python-compatible text helpers', () => {
    it('splits lines like str.splitlines', () => {
      expect(splitLines('a\r\nb\rc\n\nd\n')).toEqual(['a', 'b', 'c', '', 'd']);
      expect(splitLines('a\r\nb\u2028c', true)).toEqual([
        'a\r\n',
        'b\u2028',
        'c',
      ]);
      expect(splitLines('')).toEqual([]);
      expect(splitLines('x\x1cy\x85z')).toEqual(['x', 'y', 'z']);
    });

    it('strips Unicode whitespace but not JS-only BOM', () => {
      expect(pyStrip('\u3000 x \u00a0')).toBe('x');
      expect(pyStrip('\ufeffx')).toBe('\ufeffx');
      expect(stripChars('--x|', '-|')).toBe('x');
    });

    it('normalizes with NFKC, lowercase and collapsed whitespace', () => {
      expect(normalizeParserText('  ＳＫＩＬＬＳ \u00a0 X ')).toBe('skills x');
      expect(collapseSpaces('a \t\n b')).toBe('a b');
      expect(pyCasefold('Straße')).toBe('strasse');
    });

    it('counts and truncates by code point', () => {
      expect(codePointLength('a😀b')).toBe(3);
      expect(truncateCodePoints('a😀b', 2)).toBe('a😀');
      expect(truncateCodePoints('abc', 10)).toBe('abc');
    });

    it('gives \\b and \\w Unicode word semantics', () => {
      const bounded = pyRegExp('\\bintern\\b', 'i');
      expect(bounded.test('Software Intern')).toBe(true);
      expect(bounded.test('International')).toBe(false);
      expect(bounded.test('Thựcintern')).toBe(false);
      expect(pyRegExp('(?<!\\w)ts(?!\\w)').test('ốts')).toBe(false);
      expect(pyRegExp('^\\w+$').test('Đạt_1')).toBe(true);
      expect(pyRegExp('[\\s,]+').test('\u3000')).toBe(true);
    });
  });
});

describe('LayoutQuoteIndex', () => {
  it('returns the raw UTF-16 slice for a whitespace-wrapped quote after an emoji', () => {
    const text = '😀 Intro\nSenior\n\tEngineer here';
    const hit = new LayoutQuoteIndex(text).locate('Senior Engineer')!;
    expect(hit.text).toBe('Senior\n\tEngineer');
    expect(text.slice(hit.start, hit.end)).toBe(hit.text);
    expect(hit.start).toBe(text.indexOf('Senior'));
    // The UTF-16 range round-trips through code-point offsets.
    const offsets = new SourceOffsets(text);
    expect(
      offsets.slice(
        offsets.toCodePoint(hit.start),
        offsets.toCodePoint(hit.end),
      ),
    ).toBe(hit.text);
  });

  it('treats NBSP and CRLF as whitespace but never folds anything else', () => {
    const text = 'Senior\u00a0Engineer\r\nEngineers at X';
    const index = new LayoutQuoteIndex(text);
    expect(index.locate('Senior Engineer')?.text).toBe('Senior\u00a0Engineer');
    expect(index.locate('  \n ')).toBeNull();
    expect(index.locate('senior engineer')).toBeNull();
    expect(index.locate('Senior Engineers')).toBeNull();
    expect(index.locate('Senior-Engineer')).toBeNull();
    expect(index.locate('Senior Engineer.')).toBeNull();
  });

  it('rejects a normalized duplicate unless uniqueness is not required', () => {
    const text = 'X Y then X\nY and X  Y';
    const index = new LayoutQuoteIndex(text);
    expect(index.locate('X Y')).toBeNull();
    expect(index.locate('X Y', false)?.start).toBe(0);
    // Overlapping occurrences also count.
    expect(new LayoutQuoteIndex('aaa').locate('aa')).toBeNull();
  });

  it('confines a view to its parent range and rejects invalid ranges', () => {
    const text = 'Alpha beta\nGamma delta\nalpha';
    const index = new LayoutQuoteIndex(text);
    const view = index.within(0, 10);
    expect(view.locate('Gamma delta')).toBeNull();
    expect(view.locate('Alpha  beta')?.text).toBe('Alpha beta');
    const second = index.within(11, text.length);
    const hit = second.locate('Gamma delta')!;
    // Offsets are relative to the view.
    expect(second.length).toBe(text.length - 11);
    expect(text.slice(11 + hit.start, 11 + hit.end)).toBe('Gamma delta');
    expect(() => index.within(0, text.length + 1)).toThrow(RangeError);
    expect(() => index.within(5, 2)).toThrow(RangeError);
  });
});
