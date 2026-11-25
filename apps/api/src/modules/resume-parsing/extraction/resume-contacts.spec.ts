import {
  extractEmails,
  extractLinks,
  extractPhones,
  pageForOffset,
} from './resume-contacts';

describe('resume-contacts', () => {
  describe('emails', () => {
    it('lowercases, deduplicates and locates', () => {
      const text =
        'Contact: A.Nguyen@Example.com or a.nguyen@example.com\nother@mail.vn';
      const emails = extractEmails(text);
      expect(emails.map((item) => item.value)).toEqual([
        'a.nguyen@example.com',
        'other@mail.vn',
      ]);
      expect(text.slice(emails[0].start, emails[0].end)).toBe(
        'A.Nguyen@Example.com',
      );
    });

    it('takes the page from page spans', () => {
      const pages = [
        { page: 1, start: 0, end: 10 },
        { page: 2, start: 12, end: 40 },
      ];
      expect(extractEmails('0123456789\n\nx@example.com', pages)[0].page).toBe(
        2,
      );
      expect(pageForOffset(pages, 11)).toBeNull();
      expect(pageForOffset(pages, null)).toBeNull();
    });
  });

  describe('phones', () => {
    it('maps Vietnamese numbers to E.164', () => {
      const phones = extractPhones('Phone: 0901 234 567 | mail');
      expect(phones).toHaveLength(1);
      expect(phones[0].value).toBe('0901 234 567');
      expect(phones[0].e164).toBe('+84901234567');
    });

    it('keeps the international prefix', () => {
      expect(extractPhones('Tel: +1 (415) 555-0132')[0].e164).toBe(
        '+14155550132',
      );
    });

    it('leaves unknown national formats without E.164', () => {
      const phones = extractPhones('Call 415.555.0132');
      expect(phones).toHaveLength(1);
      expect(phones[0].e164).toBeNull();
    });

    it('rejects date ranges and short numbers', () => {
      expect(extractPhones('2018 - 2022\nGPA 3.5\n12345678')).toEqual([]);
      expect(extractPhones('2019 2020 2021')).toEqual([]);
    });

    it('dedupes phones by digits and keeps exact offsets', () => {
      const text = 'Call 0901 234 567 or mail, then 0901234567.';
      const phones = extractPhones(text);
      expect(phones).toHaveLength(1);
      expect(phones[0].value).toBe('0901 234 567');
      expect(text.slice(phones[0].start, phones[0].end)).toBe('0901 234 567');
    });
  });

  describe('links', () => {
    it('finds scheme-less LinkedIn and trims trailing punctuation', () => {
      const text = 'linkedin.com/in/nva | https://github.com/nva.';
      const links = extractLinks(text);
      expect(links.map((item) => item.kind)).toEqual(['LINKEDIN', 'GITHUB']);
      expect(links[0].url).toBe('https://linkedin.com/in/nva');
      expect(links[1].url).toBe('https://github.com/nva');
      expect(text.slice(links[0].start!, links[0].end!)).toBe(
        'linkedin.com/in/nva',
      );
      expect(new Set(links.map((item) => item.source))).toEqual(
        new Set(['TEXT']),
      );
    });

    it('keeps annotation-only links without offsets', () => {
      const links = extractLinks('no links in text', [
        'https://www.behance.net/nva',
        'mailto:a@b.co',
      ]);
      expect(links).toHaveLength(1);
      expect(links[0].kind).toBe('BEHANCE');
      expect(links[0].source).toBe('ANNOTATION');
      expect(links[0].start).toBeNull();
      expect(links[0].end).toBeNull();
    });

    it('merges text and annotation into BOTH', () => {
      const links = extractLinks('see github.com/nva', [
        'https://github.com/nva/',
      ]);
      expect(links).toHaveLength(1);
      expect(links[0].source).toBe('BOTH');
      expect(links[0].url).toBe('https://github.com/nva/');
      expect(links[0].start).not.toBeNull();
    });

    it('classifies other hosts as websites; emails and tech names are not links', () => {
      const links = extractLinks(
        'Portfolio: https://nva.dev/work, node.js, a@github.com, ASP.NET',
      );
      expect(links.map((item) => item.kind)).toEqual(['WEBSITE']);
      expect(links[0].url).toBe('https://nva.dev/work');
    });

    it('classifies known hosts', () => {
      const text =
        'x.com/nva youtu.be/abc orcid.org/0000-0001 scholar.google.com/citations?user=1';
      expect(extractLinks(text).map((item) => item.kind)).toEqual([
        'TWITTER',
        'YOUTUBE',
        'ORCID',
        'SCHOLAR',
      ]);
    });
  });
});
