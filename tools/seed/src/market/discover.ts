import { inlineText, parseHtml } from './dom.js';
import { jobIdFromUrl, stripQuery } from './topcv-urls.js';

export interface ListingJob {
  externalJobId: string;
  url: string;
}

export interface ListingPage {
  reportedTotal: number | null;
  currentPage: number | null;
  totalPages: number | null;
  jobs: ListingJob[];
}

/** Parse one TopCV category/search listing page (offline-friendly). */
export function extractListingPage(html: string): ListingPage {
  const doc = parseHtml(html);

  const title = doc.querySelector('title')?.textContent ?? '';
  const totalMatch = title.match(/([\d.]+)\s+việc làm/);
  const reportedTotal = totalMatch ? Number(totalMatch[1]!.replace(/\./g, '')) : null;

  const pageText = (inlineText(doc.querySelector('#job-listing-paginate-text')) ?? '').replace(
    /\u00a0/g,
    ' ',
  );
  const pageMatch = pageText.match(/(\d+)\s*\/\s*(\d+)\s*trang/);

  const jobs: ListingJob[] = [];
  const seen = new Set<string>();
  for (const card of Array.from(doc.querySelectorAll('.job-item-search-result'))) {
    const id = card.getAttribute('data-job-id')?.trim();
    if (!id || seen.has(id)) continue;
    let url: string | null = null;
    for (const a of Array.from(card.querySelectorAll('a'))) {
      const href = a.getAttribute('href');
      if (href && jobIdFromUrl(href)) {
        url = stripQuery(href);
        break;
      }
    }
    if (!url) continue;
    seen.add(id);
    jobs.push({ externalJobId: id, url });
  }

  return {
    reportedTotal,
    currentPage: pageMatch ? Number(pageMatch[1]) : null,
    totalPages: pageMatch ? Number(pageMatch[2]) : null,
    jobs,
  };
}
