import { describe, expect, it } from '@jest/globals';
import {
  normalizeResumeName,
  resumeNameFromFilename,
} from './resume-name.util';

describe('normalizeResumeName', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeResumeName('  Frontend \n Developer  ')).toBe(
      'Frontend Developer',
    );
  });

  it.each([
    ['not a string', 42],
    ['an object', { name: 'x' }],
    ['blank', '  \t '],
    ['over 120 characters', 'x'.repeat(121)],
    ['a control character', 'a\u0007b'],
  ])('rejects %s', (_label, value) => {
    expect(normalizeResumeName(value)).toBeNull();
  });

  it('accepts exactly 120 characters', () => {
    expect(normalizeResumeName('x'.repeat(120))).toHaveLength(120);
  });
});

describe('resumeNameFromFilename', () => {
  it.each([
    ['cv.pdf', 'cv'],
    ['C:\\Users\\a\\My  CV.PDF', 'My CV'],
    ['/tmp/a/b/Nguyễn Văn A.pdf', 'Nguyễn Văn A'],
    ['no-extension', 'no-extension'],
  ])('derives a name from %s', (filename, expected) => {
    expect(resumeNameFromFilename(filename)).toBe(expected);
  });

  it.each(['', '.pdf', '   .pdf', '\u0000\u0001.pdf', 'folder/'])(
    'uses the neutral fallback for %j',
    (filename) => {
      expect(resumeNameFromFilename(filename)).toBe('CV');
    },
  );

  it('limits the name to 120 characters', () => {
    expect(resumeNameFromFilename(`${'a'.repeat(200)}.pdf`)).toHaveLength(120);
  });
});
