import { joinLines, splitLines } from './lines';

describe('splitLines', () => {
  it('returns an empty list for absent or blank text', () => {
    expect(splitLines(null)).toEqual([]);
    expect(splitLines(undefined)).toEqual([]);
    expect(splitLines('')).toEqual([]);
    expect(splitLines(' \r\n \n\t')).toEqual([]);
  });

  it('splits on LF and CRLF, trims lines and drops empty ones', () => {
    expect(splitLines('  a \r\n\r\nb\n \n c')).toEqual(['a', 'b', 'c']);
  });
});

describe('joinLines', () => {
  it('returns null when there are no lines', () => {
    expect(joinLines(null)).toBeNull();
    expect(joinLines(undefined)).toBeNull();
    expect(joinLines([])).toBeNull();
  });

  it('joins lines with a newline', () => {
    expect(joinLines(['a', 'b'])).toBe('a\nb');
  });
});
