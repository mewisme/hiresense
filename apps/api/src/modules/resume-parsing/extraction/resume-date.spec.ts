import {
  countDateRanges,
  dateTokenPrecision,
  findDateRanges,
  hasDateRange,
  isCurrentToken,
  makeIsoDate,
  monthIndex,
  parseDateRange,
  parseDateToken,
} from './resume-date';

const REFERENCE = '2026-08-18';

describe('resume-date', () => {
  describe('parseDateRange', () => {
    it('matches Vietnamese current tokens in NFC and NFD with original spans', () => {
      for (const suffix of [
        '01/2020 – hiện nay',
        '01/2020 đến nay',
        '01/2020 - đến hiện tại',
        'Tháng 1/2020 - Hiện tại',
      ]) {
        const composed = `Engineer | Acme  ${suffix}`;
        const decomposed = composed.normalize('NFD');
        expect(decomposed).not.toBe(composed);
        for (const [line, expected] of [
          [composed, suffix],
          [decomposed, suffix.normalize('NFD')],
        ]) {
          const parsed = parseDateRange(line, REFERENCE);
          expect(parsed).not.toBeNull();
          expect(parsed?.startDate).toBe('2020-01-01');
          expect(parsed?.isCurrent).toBe(true);
          expect(parsed?.endDate).toBeNull();
          expect(parsed?.rawText).toBe(expected);
          expect(line.slice(parsed!.spanStart, parsed!.spanEnd)).toBe(expected);
        }
      }
    });

    it('respects word and digit boundaries', () => {
      for (const line of [
        '01/2020 – Nowhere',
        'Jan 2020 - Nowhere',
        '12020 - 2021',
        '2020 - 20210',
        'x2020 - 2021',
      ]) {
        expect(parseDateRange(line, REFERENCE)).toBeNull();
      }
    });

    it('parses supported formats with end-of-year semantics for bare years', () => {
      const parsed = parseDateRange('Jan 2020 - Dec 2022', REFERENCE);
      expect([parsed?.startDate, parsed?.endDate]).toEqual([
        '2020-01-01',
        '2022-12-01',
      ]);
      const years = parseDateRange('2018 - 2022', REFERENCE);
      expect([years?.startDate, years?.endDate]).toEqual([
        '2018-01-01',
        '2022-12-01',
      ]);
      const iso = parseDateRange('2020/03 to 2021-04', REFERENCE);
      expect([iso?.startDate, iso?.endDate]).toEqual([
        '2020-03-01',
        '2021-04-01',
      ]);
      const vi = parseDateRange('tháng 3/2020 đến tháng 04 2021', REFERENCE);
      expect([vi?.startDate, vi?.endDate]).toEqual([
        '2020-03-01',
        '2021-04-01',
      ]);
    });

    it('rejects inverted ranges, future current starts and impossible months', () => {
      expect(parseDateRange('2024 - 2020', REFERENCE)).toBeNull();
      expect(parseDateRange('2030 - present', REFERENCE)).toBeNull();
      expect(parseDateRange('2030 - present')?.isCurrent).toBe(true);
      expect(parseDateRange('0000 - 2020', REFERENCE)).toBeNull();
      expect(parseDateRange('2020/13 - 2021', REFERENCE)).toBeNull();
    });

    it('uses the first range only, and findDateRanges returns every valid one', () => {
      const line = '2024 - 2020 then 2018 - 2019';
      expect(parseDateRange(line, REFERENCE)).toBeNull();
      const all = findDateRanges(line, REFERENCE);
      expect(all.map((item) => item.rawText)).toEqual(['2018 - 2019']);
      expect(line.slice(all[0].spanStart, all[0].spanEnd)).toBe('2018 - 2019');
      expect(countDateRanges('2024 - 2020\n2018 - 2019\nnone')).toBe(2);
      expect(hasDateRange('Jan 2020 - Present')).toBe(true);
      expect(hasDateRange('Built 3 things')).toBe(false);
    });

    it('keeps spans in original coordinates for fullwidth NFKC text', () => {
      const line = 'Dev １２/２０２０ - Present';
      const parsed = parseDateRange(line, REFERENCE);
      expect(parsed?.startDate).toBe('2020-12-01');
      expect(parsed?.rawText).toBe('１２/２０２０ - Present');
      expect(parsed?.spanStart).toBe(4);
      expect(parsed?.spanEnd).toBe(line.length);
    });
  });

  describe('tokens', () => {
    it('reports precision', () => {
      expect(dateTokenPrecision('2020')).toBe('YEAR');
      expect(dateTokenPrecision('Jan 2020')).toBe('MONTH');
      expect(dateTokenPrecision('03/2020')).toBe('MONTH');
      expect(dateTokenPrecision('tháng 3/2020')).toBe('MONTH');
      expect(dateTokenPrecision('15/03/2020')).toBe('DAY');
      expect(dateTokenPrecision('2020-03-15')).toBe('DAY');
      expect(dateTokenPrecision('Present')).toBeNull();
      expect(dateTokenPrecision('hiện tại')).toBeNull();
      expect(dateTokenPrecision('banana')).toBeNull();
    });

    it('recognizes current tokens', () => {
      expect(isCurrentToken('Hiện nay')).toBe(true);
      expect(isCurrentToken('to present')).toBe(true);
      expect(isCurrentToken('Nowhere')).toBe(false);
    });

    it('throws for unsupported tokens like Python ValueError', () => {
      expect(() => parseDateToken('soon', false)).toThrow(RangeError);
      expect(() => parseDateToken('13/2020', false)).toThrow(RangeError);
      expect(parseDateToken('2020', true)).toBe('2020-12-01');
      expect(parseDateToken('2020', false)).toBe('2020-01-01');
    });

    it('builds valid ISO dates and month indexes', () => {
      expect(makeIsoDate(2024, 2, 29)).toBe('2024-02-29');
      expect(() => makeIsoDate(2023, 2, 29)).toThrow(RangeError);
      expect(() => makeIsoDate(0, 1)).toThrow(RangeError);
      expect(monthIndex('2020-03-01')).toBe(2020 * 12 + 2);
    });
  });
});
