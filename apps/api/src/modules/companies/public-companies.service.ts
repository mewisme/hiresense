import { Injectable, NotFoundException } from '@nestjs/common';
import type { PublicCompaniesQueryDto } from './dto/public-companies-query.dto';
import { CompaniesRepository } from './repositories/companies.repository';

@Injectable()
export class PublicCompaniesService {
  constructor(private readonly companiesRepository: CompaniesRepository) {}

  async list(query: PublicCompaniesQueryDto) {
    const now = new Date();
    const [items, total] = await Promise.all([
      this.companiesRepository.findPublicPage({
        q: query.q,
        industryId: query.industryId,
        location: query.location,
        now,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.companiesRepository.countPublic({
        q: query.q,
        industryId: query.industryId,
        location: query.location,
        now,
      }),
    ]);
    return {
      items: items.map((company) => this.toPublicCompany(company)),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
      },
    };
  }

  async detail(companyId: string) {
    const company = await this.companiesRepository.findPublicByPublicId(
      companyId,
      new Date(),
    );
    if (!company) throw new NotFoundException('Company not found');
    return this.toPublicCompany(company);
  }

  private toPublicCompany(
    company: Awaited<
      ReturnType<CompaniesRepository['findPublicByPublicId']>
    > extends infer T
      ? NonNullable<T>
      : never,
  ) {
    return {
      id: company.publicId,
      name: company.name,
      slug: company.slug,
      description: company.description,
      websiteUrl: company.websiteUrl,
      headquartersAddress: company.headquartersAddress,
      companySizeMin: company.companySizeMin,
      companySizeMax: company.companySizeMax,
      industries: company.industries.map((item) => ({
        id: item.industry.publicId,
        name: item.industry.name,
      })),
      activeJobCount: company._count.jobs,
    };
  }
}
