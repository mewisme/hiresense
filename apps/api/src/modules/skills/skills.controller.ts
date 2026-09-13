import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { Auth } from '../auth/decorators/auth.decorator';
import { CreateSkillDto } from './dto/create-skill.dto';
import { ListSkillsQueryDto } from './dto/list-skills-query.dto';
import { SkillsService } from './skills.service';

@Controller('skills')
export class SkillsController {
  constructor(private readonly skillsService: SkillsService) {}

  @Get()
  @Auth()
  listSkills(@Query() query: ListSkillsQueryDto) {
    return this.skillsService.listActiveSkills(query.categoryId);
  }

  @Get(':skillId')
  @Auth()
  async getSkill(@Param('skillId', ParsePublicIdPipe) skillId: string) {
    return this.skillsService.toResponse(
      await this.skillsService.getSkillById(skillId),
    );
  }

  @Post()
  @Auth('ADMIN')
  async createSkill(@Body() dto: CreateSkillDto) {
    const skill = await this.skillsService.createCanonicalSkill({
      name: dto.name,
      categoryId: dto.categoryId,
      description: dto.description,
    });
    return this.skillsService.toResponse(skill);
  }
}
