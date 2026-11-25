export function buildCompanyLogoUrl(company: {
  publicId: string;
  logoFileObjectId: bigint | null;
  logoFile: { sha256: string | null } | null;
  logoSourceUrl: string | null;
}): string | null {
  const sha256 = company.logoFile?.sha256;
  // Stored copy first; the market source's original is the fallback until one exists.
  if (company.logoFileObjectId === null || !sha256)
    return company.logoSourceUrl;
  return `/api/public/companies/${company.publicId}/logo?v=${sha256.slice(0, 8)}`;
}
