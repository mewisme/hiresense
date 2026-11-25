import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CompanyAccessService,
  type CompanyActor,
} from '../companies/company-access.service';
import type { ApplicationFilterOptionsQueryDto } from './dto/application-filter-options-query.dto';
import { APPLICATION_VIEW_MEMBERSHIP_ROLES } from './policies/application-access.policy';
import {
  ApplicationFilterOptionsRepository,
  type ApplicationOptionsAudience,
} from './repositories/application-filter-options.repository';

@Injectable()
export class ApplicationFilterOptionsService {
  constructor(
    private readonly repository: ApplicationFilterOptionsRepository,
    private readonly companyAccess: CompanyAccessService,
  ) {}

  async list(
    actor: CompanyActor,
    audience: ApplicationOptionsAudience,
    query: ApplicationFilterOptionsQueryDto,
  ) {
    if (query.companyIds?.length) {
      if (audience === 'candidate') {
        if (
          (await this.repository.countCompanies(
            actor,
            audience,
            query.companyIds,
          )) !== query.companyIds.length
        )
          throw new NotFoundException('Application company not found');
      } else {
        for (const id of query.companyIds)
          await this.companyAccess.requireCompanyAccess(
            actor,
            id,
            APPLICATION_VIEW_MEMBERSHIP_ROLES,
          );
      }
    }
    if (query.ids?.length) {
      const available =
        query.kind === 'COMPANY'
          ? await this.repository.countCompanies(actor, audience, query.ids)
          : await this.repository.countJobs(actor, audience, query.ids);
      if (available !== query.ids.length)
        throw new NotFoundException('Application filter option not found');
      if (
        query.kind === 'JOB' &&
        query.companyIds?.length &&
        (await this.repository.countJobs(
          actor,
          audience,
          query.ids,
          query.companyIds,
        )) !== query.ids.length
      )
        throw new BadRequestException(
          'Selected jobs do not belong to selected companies',
        );
    }
    const { items, total } = await this.repository.list(actor, audience, query);
    return {
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }
}
