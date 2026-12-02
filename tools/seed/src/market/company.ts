import { blockText, inlineText, parseHtml } from './dom.js';
import { originalAssetUrl, parseCompanySize } from './mappers.js';
import { scrubPii } from './pii.js';
import { SCHEMA_VERSION, SOURCE, type RawCompanyV2 } from './schema.js';
import { companyIdFromUrl } from './topcv-urls.js';

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isTopcvHost(host: string | null): boolean {
  return !host || host === 'topcv.vn' || host.endsWith('.topcv.vn');
}

export function extractCompanyPage(
  html: string,
  finalUrl: string,
  crawledAt: string = new Date().toISOString(),
): RawCompanyV2 {
  const doc = parseHtml(html);
  const externalCompanyId = companyIdFromUrl(finalUrl);
  if (!externalCompanyId) throw new Error('PARSE_FAILED: company id not found in URL');
  const name = inlineText(doc.querySelector('h1'));
  if (!name) throw new Error('PARSE_FAILED: company page has no name');

  let websiteUrl: string | null = null;
  for (const a of Array.from(doc.querySelectorAll('a.box-company-info__item--text'))) {
    const href = a.getAttribute('href')?.trim();
    if (href && /^https?:\/\//i.test(href) && !isTopcvHost(hostOf(href))) {
      websiteUrl = href;
      break;
    }
  }

  const logoSrc = (
    doc.querySelector('.company-image-logo img') ?? doc.querySelector('.company-logo img')
  )?.getAttribute('src');
  const logoUrl = logoSrc ? originalAssetUrl(logoSrc) : null;
  let coverUrl: string | null = null;
  for (const img of Array.from(doc.querySelectorAll('.company-cover img'))) {
    if (img.closest('.company-logo, .company-image-logo, .banner-pro')) continue;
    const src = img.getAttribute('src');
    const candidate = src ? originalAssetUrl(src) : null;
    if (candidate && candidate !== logoUrl) {
      coverUrl = candidate;
      break;
    }
  }

  const introText = blockText(
    doc.querySelector('#section-introduce .box-body .content') ??
      doc.querySelector('.intro-company_description'),
  );
  const description = introText ? scrubPii(introText).trim() || null : null;

  let address: string | null = null;
  for (const info of Array.from(doc.querySelectorAll('.company-info'))) {
    if (inlineText(info.querySelector('h2')) === 'Địa điểm công ty') {
      address = blockText(info.querySelector('.box-body__address--text'));
      break;
    }
  }

  // Brand (diamond) company pages use a different template: .info-item blocks and a footer.
  const brandInfo = new Map<string, Element>();
  for (const item of Array.from(doc.querySelectorAll('.info-item'))) {
    const label = inlineText(item.querySelector('.info-item__label'));
    const value = item.querySelector('.info-item__value');
    if (label && value && !brandInfo.has(label)) brandInfo.set(label, value);
  }
  const footerContacts = new Map<string, Element>();
  for (const li of Array.from(doc.querySelectorAll('.diamond-footer .contact-list li'))) {
    const label = inlineText(li.querySelector('strong'))?.replace(/:$/, '');
    if (label && !footerContacts.has(label)) footerContacts.set(label, li);
  }
  if (!address) {
    const li = footerContacts.get('Địa chỉ');
    const text = li ? inlineText(li)?.replace(/^Địa chỉ:?\s*/, '') : null;
    address = text || null;
  }
  if (!websiteUrl) {
    const href = footerContacts.get('Website')?.querySelector('a')?.getAttribute('href')?.trim();
    if (href && /^https?:\/\//i.test(href) && !isTopcvHost(hostOf(href))) websiteUrl = href;
  }

  const general = new Map<string, Element>();
  for (const item of Array.from(doc.querySelectorAll('.box-info-company-general-item'))) {
    const title = inlineText(item.querySelector('[class*="info--title"]'));
    const desc = item.querySelector('[class*="info--desc"]');
    if (title && desc && !general.has(title)) general.set(title, desc);
  }

  const industries: string[] = [];
  const addIndustry = (value: string | null) => {
    if (value && !industries.includes(value)) industries.push(value);
  };
  for (const label of ['Ngành nghề chính', 'Ngành nghề kinh doanh']) {
    for (const li of Array.from(brandInfo.get(label)?.querySelectorAll('li') ?? [])) {
      addIndustry(inlineText(li));
    }
  }
  addIndustry(inlineText(general.get('Ngành nghề chính') ?? null));
  addIndustry(inlineText(general.get('Ngành nghề kinh doanh') ?? null));
  for (const el of Array.from(
    doc.querySelectorAll('#more-all-industries .box-info-company-general-item__info--desc'),
  )) {
    addIndustry(inlineText(el));
  }

  const canonical =
    doc.querySelector('link[rel="canonical"]')?.getAttribute('href')?.trim() || null;

  const sizeText = inlineText(general.get('Quy mô') ?? brandInfo.get('Quy mô') ?? null);
  return {
    schemaVersion: SCHEMA_VERSION,
    source: SOURCE,
    externalCompanyId,
    sourceUrl:
      canonical ??
      finalUrl.replace(/#.*$/, '').replace(/\?.*$/, (q) => (/[?&]id=\d+/.test(q) ? q : '')),
    crawledAt,
    name,
    description,
    websiteUrl,
    address,
    sizeText,
    size: parseCompanySize(sizeText),
    industries,
    logoUrl,
    coverUrl,
  };
}
