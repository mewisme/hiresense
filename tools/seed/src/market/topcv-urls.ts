/**
 * Job id from a standard job URL (/viec-lam/<slug>/<id>.html) or a brand-page job URL
 * (/brand/<brand>/tuyen-dung/<slug>-j<id>.html).
 */
export function jobIdFromUrl(url: string): string | null {
  return (
    url.match(/\/viec-lam\/[^/]+\/(\d+)\.html/)?.[1] ??
    url.match(/\/brand\/[^/]+\/tuyen-dung\/[^/?#]*-j(\d+)\.html/)?.[1] ??
    null
  );
}

/** Company id from /cong-ty/<slug>/<id>.html or a brand page (/brand/<brand>?id=<id>). */
export function companyIdFromUrl(url: string): string | null {
  return (
    url.match(/\/cong-ty\/[^/]+\/(\d+)\.html/)?.[1] ??
    url.match(/\/brand\/[^/?#]+\?(?:[^#]*&)?id=(\d+)/)?.[1] ??
    null
  );
}

export function stripQuery(url: string): string {
  return url.replace(/[?#].*$/, '');
}

export function categoryListUrl(
  base: string,
  target: { l1: number; l2: number; l3: number },
  page: number,
  canonicalPath?: string | null,
): string {
  const root = base.replace(/\/+$/, '');
  const pathPart = canonicalPath ?? `/tim-viec-lam-x-cr${target.l1}cb${target.l2}cl${target.l3}`;
  return `${root}${pathPart}${page > 1 ? `?page=${page}` : ''}`;
}
