import http from 'node:http';

/** @typedef {import('../src/features/public/types').PublicJobListItem} PublicJobListItem */
/** @typedef {import('../src/features/public/types').PublicCompany} PublicCompany */
/** @typedef {import('../src/features/public/types').JobFacets} JobFacets */

/** @type {PublicCompany[]} */
const companies = ['Alpha', 'Beta'].map((name, index) => ({
  id: `Company0000${index + 1}`,
  name: `${name} Stability Company`,
  slug: `${name.toLowerCase()}-stability`,
  description: `${name} isolated public fixture`,
  websiteUrl: null,
  headquartersAddress: index === 0 ? 'Hanoi' : 'Danang',
  logoUrl: null,
  companySizeMin: index === 0 ? 10 : 100,
  companySizeMax: index === 0 ? 20 : 200,
  industries: [{ id: `Industry000${index + 1}`, name: index === 0 ? 'Software' : 'Finance' }],
  activeJobCount: index + 1,
}));

/** @type {PublicJobListItem[]} */
const jobs = companies.map((company, index) => ({
  id: `Job00000000${index + 1}`,
  slug: `stability-job-${index + 1}`,
  status: 'PUBLISHED',
  firstPublishedAt: '2026-11-01T00:00:00Z',
  company,
  version: {
    id: `Version0000${index + 1}`,
    versionNo: 1,
    title: index === 0 ? 'Alpha Backend Engineer' : 'Beta Data Analyst',
    summary: `${company.name} vacancy`,
    description: 'Isolated browser fixture',
    responsibilities: null,
    requirements: [],
    benefits: [],
    employmentType: 'FULL_TIME',
    workplaceType: index === 0 ? 'REMOTE' : 'HYBRID',
    experienceMinMonths: 0,
    experienceMaxMonths: 36,
    educationMinDegree: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    applicationDeadline: '2099-12-31T00:00:00Z',
    publishedAt: '2026-11-01T00:00:00Z',
    seniorityLevel: null,
    seniorityLabel: null,
    openings: null,
    genderRequirement: null,
    ageMin: null,
    ageMax: null,
    requirementTags: [],
    salaryNegotiable: false,
    salaryPeriod: null,
    salaryBasis: null,
    workingTime: [],
    howToApply: [],
    managementExperienceMonths: null,
    categories: [],
    industries: [],
    benefitTags: [],
    locations: [
      {
        displayName: company.headquartersAddress ?? '',
        city: company.headquartersAddress,
        region: null,
        countryCode: 'VN',
        streetAddress: null,
        ward: null,
        postalCode: null,
        addressText: null,
      },
    ],
    skills: [
      {
        skillId: `Skill000000${index + 1}`,
        name: index === 0 ? 'TypeScript' : 'SQL',
        importance: 1,
        isRequired: true,
        weight: '1',
        minExperienceMonths: 0,
      },
    ],
  },
}));

/** @type {JobFacets} */
const facets = {
  industries: companies.map((company) => ({ ...company.industries[0], count: 1 })),
  locations: companies.map((company) => ({
    name: company.headquartersAddress ?? '',
    countryCode: 'VN',
    count: 1,
  })),
  employmentTypes: [{ value: 'FULL_TIME', count: 2 }],
  workplaceTypes: [
    { value: 'REMOTE', count: 1 },
    { value: 'HYBRID', count: 1 },
  ],
  skills: jobs.map((job) => ({
    id: job.version.skills[0].skillId,
    name: job.version.skills[0].name,
    count: 1,
  })),
};
const failedOnce = new Set();
const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  response.setHeader('Content-Type', 'application/json');
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'GET') {
    response.writeHead(404).end('{}');
    return;
  }
  if (url.pathname === '/health') {
    response.end('{"status":"ok"}');
    return;
  }
  if (url.pathname === '/api/discovery/job-facets') {
    response.end(JSON.stringify(facets));
    return;
  }
  if (url.pathname === '/api/auth/me' || url.pathname === '/api/auth/refresh') {
    response.writeHead(401).end('{"message":"Unauthorized"}');
    return;
  }
  // Detail endpoints used by server-side public detail pages. Ids prefixed "Outage" simulate an
  // upstream failure; "OutageOnce" fails only for its first request, then serves the first fixture.
  const detailJob = url.pathname.match(/^\/api\/jobs\/([^/]+)(\/related)?$/);
  const detailCompany = url.pathname.match(/^\/api\/public\/companies\/([^/]+)(\/jobs)?$/);
  if (detailJob || detailCompany) {
    const [, id, suffix] = detailJob ?? detailCompany;
    const outage = id.startsWith('Outage');
    if (outage) {
      const key = url.pathname;
      if (id.startsWith('OutageAlways') || !failedOnce.has(key)) {
        failedOnce.add(key);
        response.writeHead(503).end('{"message":"PRIVATE_UPSTREAM_DIAGNOSTIC"}');
        return;
      }
    }
    if (detailJob) {
      const job = outage ? { ...jobs[0], id } : jobs.find((item) => item.id === id);
      if (!job) {
        response.writeHead(404).end('{"message":"Job not found"}');
        return;
      }
      response.end(JSON.stringify(suffix ? { items: [] } : job));
      return;
    }
    const company = outage ? { ...companies[0], id } : companies.find((item) => item.id === id);
    if (!company) {
      response.writeHead(404).end('{"message":"Company not found"}');
      return;
    }
    const companyJobs = jobs.filter((item) => outage || item.company.id === company.id);
    response.end(
      JSON.stringify(
        suffix
          ? {
              items: companyJobs,
              pagination: { page: 1, limit: 12, total: companyJobs.length, totalPages: 1 },
            }
          : company,
      ),
    );
    return;
  }
  if (!['/api/jobs', '/api/public/companies'].includes(url.pathname)) {
    response.writeHead(404).end('{}');
    return;
  }
  const params = url.searchParams;
  let query = (params.get('q') ?? '').trim().toLowerCase();
  if (query.startsWith('ssr-null-')) {
    const key = `${url.pathname}:${query}`;
    if (!failedOnce.has(key)) {
      failedOnce.add(key);
      response.writeHead(503).end('{"message":"Controlled initial SSR failure"}');
      return;
    }
    query = '';
  }
  const location = (params.get('location') ?? '').toLowerCase();
  const industries = params.getAll('industryId');
  const selected = companies.filter(
    (company) =>
      (!query ||
        `${company.name} ${jobs.find((job) => job.company.id === company.id)?.version.title}`
          .toLowerCase()
          .includes(query)) &&
      (!location || company.headquartersAddress?.toLowerCase().includes(location)) &&
      (!industries.length ||
        company.industries.some((industry) => industries.includes(industry.id))) &&
      (!params.has('sizeMin') || (company.companySizeMax ?? 0) >= Number(params.get('sizeMin'))) &&
      (!params.has('sizeMax') || (company.companySizeMin ?? 0) <= Number(params.get('sizeMax'))) &&
      (!params.has('minActiveJobs') ||
        company.activeJobCount >= Number(params.get('minActiveJobs'))),
  );
  const items =
    url.pathname === '/api/jobs'
      ? jobs.filter(
          (job) =>
            selected.some((company) => company.id === job.company.id) &&
            (!params.has('companyId') || job.company.id === params.get('companyId')) &&
            (!params.has('skillId') ||
              job.version.skills.some((skill) => params.getAll('skillId').includes(skill.skillId))),
        )
      : selected;
  const page = Math.max(1, Number(params.get('page') ?? 1));
  const limit = Math.max(1, Number(params.get('limit') ?? 20));
  response.end(
    JSON.stringify({
      items: items.slice((page - 1) * limit, page * limit),
      pagination: { page, limit, total: items.length, totalPages: Math.ceil(items.length / limit) },
    }),
  );
});
server.listen(Number(process.argv[2] ?? 4400), '127.0.0.1');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
