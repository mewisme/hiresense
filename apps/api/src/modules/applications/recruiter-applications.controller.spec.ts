import { NotFoundException, StreamableFile } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { ApplicationsService } from './applications.service';
import { RecruiterApplicationsController } from './recruiter-applications.controller';
import { RecruiterApplicationInboxController } from './recruiter-application-inbox.controller';
import type { RecruiterApplicationsQueryDto } from './dto/recruiter-applications-query.dto';

const actor: AuthenticatedUser = {
  id: 9n,
  publicId: 'Admin0000001',
  sessionId: 10n,
  sessionPublicId: 'Session00001',
  email: 'admin@example.test',
  roles: ['ADMIN'],
};

describe('RecruiterApplicationsController actor forwarding', () => {
  it('forwards the complete admin actor for all application reads and mutations', async () => {
    const denied = async () => {
      throw new NotFoundException('Application not found');
    };
    const listStagesForRecruiter = jest.fn(denied);
    const listForRecruiter = jest.fn(denied);
    const getForRecruiter = jest.fn(denied);
    const changeStage = jest.fn(denied);
    const markViewed = jest.fn(denied);
    const controller = new RecruiterApplicationsController({
      listStagesForRecruiter,
      getForRecruiter,
      changeStage,
      markViewed,
    } as unknown as ApplicationsService);
    const inboxController = new RecruiterApplicationInboxController({
      listForRecruiter,
    } as unknown as ApplicationsService);
    const query = { page: 1, limit: 20 } as RecruiterApplicationsQueryDto;
    const change = { stageId: 'Stage0000001' };

    await expect(
      controller.listStages(actor, 'Company00001'),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(inboxController.list(actor, query)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      controller.markViewed(actor, 'Company00001', 'Applicat0001'),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      controller.getDetail(actor, 'Company00001', 'Applicat0001'),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      controller.changeStage(actor, 'Company00001', 'Applicat0001', change),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(listStagesForRecruiter).toHaveBeenCalledWith('Company00001', actor);
    expect(listForRecruiter).toHaveBeenCalledWith(actor, query);
    expect(markViewed).toHaveBeenCalledWith(
      'Company00001',
      'Applicat0001',
      actor,
    );
    expect(getForRecruiter).toHaveBeenCalledWith(
      'Company00001',
      'Applicat0001',
      actor,
    );
    expect(changeStage).toHaveBeenCalledWith(
      'Company00001',
      'Applicat0001',
      actor,
      change,
    );
  });

  it.each(['downloadResume', 'previewResume', 'loadResumePreview'] as const)(
    'forwards admin actor through %s without changing stream privacy',
    async (method) => {
      const openRecruiterResume = jest.fn(async () => ({
        stream: Readable.from([Buffer.from('%PDF-test')]),
        contentType: 'application/pdf',
        sizeBytes: 9n,
        fileObject: { originalFilename: 'submitted.pdf' },
      }));
      const controller = new RecruiterApplicationsController({
        openRecruiterResume,
      } as unknown as ApplicationsService);
      const setHeader = jest.fn();
      const response = { setHeader } as unknown as Response;

      await expect(
        controller[method](actor, 'Company00001', 'Applicat0001', response),
      ).resolves.toBeInstanceOf(StreamableFile);
      expect(openRecruiterResume).toHaveBeenCalledWith(
        'Company00001',
        'Applicat0001',
        actor,
      );
      expect(setHeader).toHaveBeenCalledWith(
        'Cache-Control',
        'private, no-store',
      );
      expect(setHeader).toHaveBeenCalledWith('Pragma', 'no-cache');
      expect(setHeader).toHaveBeenCalledWith(
        'X-Content-Type-Options',
        'nosniff',
      );
      expect(setHeader).toHaveBeenCalledWith(
        'Content-Disposition',
        method === 'downloadResume'
          ? expect.stringContaining('attachment')
          : expect.stringContaining('inline'),
      );
    },
  );

  it.each(['downloadResume', 'previewResume', 'loadResumePreview'] as const)(
    'does not stream another company application through %s',
    async (method) => {
      const openRecruiterResume = jest.fn(async () => {
        throw new NotFoundException('Application not found');
      });
      const controller = new RecruiterApplicationsController({
        openRecruiterResume,
      } as unknown as ApplicationsService);
      const setHeader = jest.fn();
      const response = { setHeader } as unknown as Response;

      await expect(
        controller[method](actor, 'Company00001', 'OtherApp0001', response),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(openRecruiterResume).toHaveBeenCalledWith(
        'Company00001',
        'OtherApp0001',
        actor,
      );
      expect(setHeader).not.toHaveBeenCalled();
    },
  );
});
