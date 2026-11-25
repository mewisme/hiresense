import { Injectable, NotFoundException } from '@nestjs/common';
import type { PublicCompaniesQueryDto } from './dto/public-companies-query.dto';
import { FileStorageService } from '../files/file-storage.service';
import { CompaniesRepository } from './repositories/companies.repository';
import { buildCompanyLogoUrl } from './utils/company-logo-url.util';

@Injectable()
export class PublicCompaniesService {
  constructor(
    private readonly companiesRepository: CompaniesRepository,
    private readonly fileStorageService: FileStorageService,
  ) {}

  async list(query: PublicCompaniesQueryDto) {
    const now = new Date();
    const filters = {
      q: query.q,
      industryId: query.industryId,
      locationId: query.locationId,
      sizeMin: query.sizeMin,
      sizeMax: query.sizeMax,
      minActiveJobs: query.minActiveJobs,
      now,
    };
    const [items, total] = await Promise.all([
      this.companiesRepository.findPublicPage({
        ...filters,
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.companiesRepository.countPublic(filters),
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

  async openLogo(publicId: string) {
    const company = await this.companiesRepository.findPublicLogo(publicId);
    if (!company?.logoFileObjectId || !company.logoFile?.sha256)
      throw new NotFoundException('Company logo not found');
    const opened = await this.fileStorageService.open(company.logoFileObjectId);
    return { ...opened, sha256: company.logoFile.sha256 };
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
      logoUrl: buildCompanyLogoUrl(company),
    };
  }
}
