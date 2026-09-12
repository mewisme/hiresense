import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';

import { SkillCategoriesRepository } from './repositories/skill-categories.repository';
import { SkillsRepository } from './repositories/skills.repository';
import { SkillCategoriesController } from './skill-categories.controller';
import { SkillDictionaryService } from './skill-dictionary.service';
import { SkillsController } from './skills.controller';
import { SkillsService } from './skills.service';

@Module({
  imports: [AuthModule],

  controllers: [SkillCategoriesController, SkillsController],

  providers: [
    SkillsService,
    SkillDictionaryService,
    SkillCategoriesRepository,
    SkillsRepository,
  ],

  exports: [
    SkillsService,
    SkillDictionaryService,
    SkillCategoriesRepository,
    SkillsRepository,
  ],
})
export class SkillsModule {}
