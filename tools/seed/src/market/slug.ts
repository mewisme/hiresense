/** Slugs derive from names, are assigned once at insert and never recomputed. */
export function slugifyName(value: string, maxLength: number): string {
  let slug = value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/c\+\+/g, 'cpp')
    .replace(/c#/g, 'csharp')
    .replace(/\.net\b/g, 'dotnet')
    .replace(/&/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length > maxLength) {
    let cut = slug.slice(0, maxLength);
    const boundary = cut.lastIndexOf('-');
    if (boundary >= Math.floor(maxLength / 2)) cut = cut.slice(0, boundary);
    slug = cut.replace(/-+$/g, '');
  }
  return slug;
}

export function assignSlug(
  base: string,
  fallbackPrefix: string,
  externalId: string,
  isTaken: (slug: string) => boolean,
): string {
  if (base && !isTaken(base)) return base;
  const candidate = base ? `${base}-${externalId}` : `${fallbackPrefix}-${externalId}`;
  if (isTaken(candidate)) {
    throw new Error(`Slug collision that cannot be resolved: ${candidate}`);
  }
  return candidate;
}
