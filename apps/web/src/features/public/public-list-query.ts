import {
  createLoader,
  createSerializer,
  parseAsInteger,
  parseAsNativeArrayOf,
  parseAsString,
  type inferParserType,
} from 'nuqs/server';

const stringArrayParser = parseAsNativeArrayOf(parseAsString);

export const jobFilterParsers = {
  q: parseAsString,
  locationId: parseAsString,
  companyId: parseAsString,
  industryId: stringArrayParser,
  employmentType: parseAsString,
  workplaceType: parseAsString,
  skillId: stringArrayParser,
  experienceMinMonths: parseAsString,
  experienceMaxMonths: parseAsString,
  salaryCurrency: parseAsString,
  salaryMin: parseAsString,
  sort: parseAsString,
  page: parseAsInteger,
};

export const companiesFilterParsers = {
  q: parseAsString,
  industryId: stringArrayParser,
  locationId: parseAsString,
  sizeMin: parseAsString,
  sizeMax: parseAsString,
  minActiveJobs: parseAsString,
  page: parseAsInteger,
};

export const loadJobQuery = createLoader(jobFilterParsers);
export const loadCompanyQuery = createLoader(companiesFilterParsers);

const options = {
  clearOnDefault: true,
  processUrlSearchParams: (params: URLSearchParams) => {
    params.sort();
    return params;
  },
};
const serializeJobs = createSerializer(jobFilterParsers, options);
const serializeCompanies = createSerializer(companiesFilterParsers, options);

function cleanQuery<T extends Record<string, string | string[] | number | null>>(values: T): T {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => {
      if (Array.isArray(value)) {
        const cleaned = value.map((item) => item.trim()).filter(Boolean);
        return [key, cleaned.length ? cleaned : null];
      }
      return [key, typeof value === 'string' ? value.trim() || null : value];
    }),
  ) as T;
}

export function serializeJobQuery(values: inferParserType<typeof jobFilterParsers>): string {
  return serializeJobs(cleanQuery(values)).replace(/^\?/, '');
}

export function serializeCompanyQuery(
  values: inferParserType<typeof companiesFilterParsers>,
): string {
  return serializeCompanies(cleanQuery(values)).replace(/^\?/, '');
}

/**
 * Query for the public jobs API. `sort=relevance` is personal ranking served by the
 * candidate endpoint only, so the public (cacheable) request falls back to latest.
 */
export function publicJobsApiQuery(queryString: string): string {
  const params = new URLSearchParams(queryString);
  if (params.get('sort') === 'relevance') params.delete('sort');
  return params.toString();
}
