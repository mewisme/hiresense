import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { Prisma as PrismaNamespace } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  CompanyAccessService,
  type CompanyActor,
} from './company-access.service';
import { hasRoleAccess } from '../auth/utils/role.util';
import type { CreateCompanyDto } from './dto/create-company.dto';
import type { UpdateCompanyDto } from './dto/update-company.dto';
import { CompanyIndustriesRepository } from './repositories/company-industries.repository';
import { CompanyMembershipsRepository } from './repositories/company-memberships.repository';
import {
  CompaniesRepository,
  type CompanyWithIndustries,
} from './repositories/companies.repository';
import { IndustriesRepository } from './repositories/industries.repository';
import { normalizeCompanySlug } from './utils/company-slug.util';

const COMPANY_PROFILE_EDIT_ROLES = ['OWNER', 'ADMIN', 'RECRUITER'] as const;

@Injectable()
export class CompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companiesRepository: CompaniesRepository,
    private readonly membershipsRepository: CompanyMembershipsRepository,
    private readonly companyIndustriesRepository: CompanyIndustriesRepository,
    private readonly industriesRepository: IndustriesRepository,
    private readonly companyAccessService: CompanyAccessService,
  ) {}

  async createCompany(actor: CompanyActor, dto: CreateCompanyDto) {
    const slug = dto.slug ?? normalizeCompanySlug(dto.name);
    if (!slug)
      throw new BadRequestException('Company name cannot produce a valid slug');

    try {
      return await this.prisma.$transaction(async (tx) => {
        const company = await this.companiesRepository.create(
          {
            name: dto.name,
            slug,
            description: dto.description,
            websiteUrl: dto.websiteUrl,
            headquartersAddress: dto.headquartersAddress,
            companySizeMin: dto.companySizeMin,
            companySizeMax: dto.companySizeMax,
            createdByUserId: actor.id,
          },
          tx,
        );

        if (!hasRoleAccess(actor.roles, 'ADMIN')) {
          await this.membershipsRepository.create(
            {
              companyId: company.id,
              userId: actor.id,
              role: 'OWNER',
              status: 'ACTIVE',
              joinedAt: new Date(),
            },
            tx,
          );
        }

        if (dto.industries?.length) {
          const industries = await this.industriesRepository.upsertByNames(
            dto.industries,
            tx,
          );
          await this.companyIndustriesRepository.replace(
            company.id,
            industries.map((industry) => industry.id),
            tx,
          );
        }

        const hydrated = await this.companiesRepository.findByIdWithIndustries(
          company.id,
          tx,
        );
        if (!hydrated)
          throw new InternalServerErrorException(
            'Company disappeared after creation',
          );
        return this.toCompanyResponse(hydrated);
      });
    } catch (error) {
      if (
        error instanceof PrismaNamespace.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException('Company slug is already in use');
      throw error;
    }
  }

  async updateCompany(
    actor: CompanyActor,
    companyId: string,
    dto: UpdateCompanyDto,
  ) {
    if (Object.values(dto).every((value) => value === undefined))
      throw new BadRequestException(
        'At least one company field must be provided',
      );

    return this.prisma.$transaction(async (tx) => {
      const membership = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        COMPANY_PROFILE_EDIT_ROLES,
        tx,
      );
      const nextMin =
        dto.companySizeMin !== undefined
          ? dto.companySizeMin
          : membership.company.companySizeMin;
      const nextMax =
        dto.companySizeMax !== undefined
          ? dto.companySizeMax
          : membership.company.companySizeMax;
      if (nextMin != null && nextMax != null && nextMin > nextMax)
        throw new BadRequestException(
          'companySizeMin must be less than or equal to companySizeMax',
        );

      await this.companiesRepository.update(
        membership.company.id,
        {
          name: dto.name,
          description: dto.description,
          websiteUrl: dto.websiteUrl,
          headquartersAddress: dto.headquartersAddress,
          companySizeMin: dto.companySizeMin,
          companySizeMax: dto.companySizeMax,
        },
        tx,
      );

      if (dto.industries !== undefined) {
        const industries = await this.industriesRepository.upsertByNames(
          dto.industries,
          tx,
        );
        await this.companyIndustriesRepository.replace(
          membership.company.id,
          industries.map((industry) => industry.id),
          tx,
        );
      }

      const company = await this.companiesRepository.findByIdWithIndustries(
        membership.company.id,
        tx,
      );
      if (!company)
        throw new InternalServerErrorException(
          'Company disappeared after update',
        );
      return this.toCompanyResponse(company);
    });
  }

  async getMyCompanies(userId: bigint) {
    const memberships =
      await this.membershipsRepository.findActiveByUserId(userId);
    return memberships.map((membership) => ({
      id: membership.publicId,
      role: membership.role,
      status: membership.status,
      joinedAt: membership.joinedAt,
      company: this.toCompanyResponse(membership.company),
    }));
  }

  async getCompanyForActor(actor: CompanyActor, companyId: string) {
    const { company, membership, scope } =
      await this.companyAccessService.requireCompanyAccess(actor, companyId);
    const canManage =
      scope === 'SYSTEM_ADMIN' ||
      (membership !== null &&
        COMPANY_PROFILE_EDIT_ROLES.some((role) => role === membership.role));
    return {
      company: this.toCompanyResponse(company),
      membership: membership
        ? {
            id: membership.publicId,
            role: membership.role,
            status: 'ACTIVE' as const,
            joinedAt: membership.joinedAt,
          }
        : null,
      accessScope: scope,
      permissions: { canManageCompany: canManage, canManageJobs: canManage },
    };
  }

  private toCompanyResponse(company: CompanyWithIndustries) {
    return {
      id: company.publicId,
      name: company.name,
      slug: company.slug,
      description: company.description,
      websiteUrl: company.websiteUrl,
      headquartersAddress: company.headquartersAddress,
      companySizeMin: company.companySizeMin,
      companySizeMax: company.companySizeMax,
      status: company.status,
      createdAt: company.createdAt,
      updatedAt: company.updatedAt,
      industries: company.industries.map((item) => ({
        id: item.industry.publicId,
        name: item.industry.name,
        normalizedName: item.industry.normalizedName,
      })),
    };
  }
}
