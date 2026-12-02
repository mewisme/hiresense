import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { NotificationPublisher } from '../notifications/notification.publisher';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { FileStorageService } from '../files/file-storage.service';
import { FileObjectsRepository } from '../files/repositories/file-objects.repository';
import { UsersService } from '../users/users.service';
import { isPrismaUniqueConstraintError } from '../../common/utils/prisma-error.util';
import type { RequestRecruiterAccessDto } from './dto/request-recruiter-access.dto';
import {
  getAccessibleWorkspaces,
  hasRoleAccess,
} from '../auth/utils/role.util';

const AVATAR_MAX_BYTES = 10 * 1024 * 1024;
const AVATAR_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Identifies the declared-type candidates by their leading signature bytes. */
function detectAvatarMimeType(buffer: Buffer | undefined): string | null {
  if (!buffer) return null;
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  )
    return 'image/jpeg';
  if (
    buffer.length >= PNG_SIGNATURE.length &&
    PNG_SIGNATURE.every((byte, index) => buffer[index] === byte)
  )
    return 'image/png';
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'image/webp';
  return null;
}

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly fileStorageService: FileStorageService,
    private readonly fileObjectsRepository: FileObjectsRepository,
    private readonly realtime: DomainRealtimePublisher,
    @Optional()
    private readonly notificationPublisher?: NotificationPublisher,
  ) {}

  async get(userId: bigint) {
    const user = await this.usersService.findById(userId);
    const recruiterRequest = await this.prisma.roleRequest.findFirst({
      where: { userId, roleCode: 'RECRUITER' },
      orderBy: { createdAt: 'desc' },
      include: {
        company: { select: { publicId: true, name: true, slug: true } },
      },
    });
    const roles = user.userRoles.map(({ role }) => role.code);
    return {
      id: user.publicId,
      email: user.email,
      emailVerified: user.emailVerifiedAt !== null,
      avatarUrl: user.avatarUrl,
      roles,
      workspaces: getAccessibleWorkspaces(roles),
      recruiterRequest: recruiterRequest
        ? {
            id: recruiterRequest.publicId,
            status: recruiterRequest.status,
            company: this.getRecruiterCompanyData(recruiterRequest.requestData),
            approvedCompany: recruiterRequest.company
              ? {
                  id: recruiterRequest.company.publicId,
                  name: recruiterRequest.company.name,
                  slug: recruiterRequest.company.slug,
                }
              : null,
            reviewedAt: recruiterRequest.reviewedAt,
            decisionReason: recruiterRequest.decisionReason,
            createdAt: recruiterRequest.createdAt,
          }
        : null,
    };
  }

  async openAvatar(userId: bigint) {
    const user = await this.usersService.findById(userId);
    if (!user.avatarFileObjectId)
      throw new NotFoundException('Avatar not found');
    const fileObject = await this.fileObjectsRepository.findActiveById(
      user.avatarFileObjectId,
    );
    if (
      !fileObject ||
      fileObject.uploadedByUserId !== userId ||
      fileObject.bucket !== 'avatars'
    ) {
      throw new NotFoundException('Avatar not found');
    }
    return this.fileStorageService.open(fileObject.id);
  }

  async uploadAvatar(userId: bigint, file: Express.Multer.File) {
    const extension = AVATAR_EXTENSIONS[file.mimetype];
    if (!extension)
      throw new BadRequestException('Avatar must be JPEG, PNG, or WebP');
    if (file.size <= 0) throw new BadRequestException('Avatar file is empty');
    if (file.size > AVATAR_MAX_BYTES)
      throw new BadRequestException('Avatar must not exceed 10 MB');
    if (
      file.size !== file.buffer?.length ||
      detectAvatarMimeType(file.buffer) !== file.mimetype
    )
      throw new BadRequestException('Avatar must be JPEG, PNG, or WebP');

    const user = await this.usersService.findById(userId);
    const revision = randomUUID();
    const objectKey = `${user.publicId}/${revision}.${extension}`;
    const avatarUrl = `/api/account/avatar?v=${revision}`;
    const stored = await this.fileStorageService.store({
      bucket: 'avatars',
      objectKey,
      originalFilename: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: BigInt(file.size),
      uploadedByUserId: userId,
      content: Readable.from(file.buffer),
    });
    let displacedFileId: bigint | null;
    try {
      displacedFileId = await this.prisma.$transaction(async (tx) => {
        const owner = await this.usersService.lockAvatarOwnerById(userId, tx);
        if (!owner) throw new NotFoundException('User not found');
        await this.usersService.updateAvatar(
          userId,
          stored.fileObject.id,
          avatarUrl,
          tx,
        );
        return owner.avatarFileObjectId;
      });
    } catch (error) {
      try {
        await this.fileStorageService.delete(stored.fileObject.id);
      } catch {
        // Compensation must not replace the original transaction error.
      }
      throw error;
    }
    if (displacedFileId && displacedFileId !== stored.fileObject.id) {
      try {
        await this.fileStorageService.delete(displacedFileId);
      } catch {
        // Best-effort cleanup; the replacement is already committed.
      }
    }
    return { avatarUrl };
  }

  async requestRecruiter(userId: bigint, dto: RequestRecruiterAccessDto) {
    const requestData = {
      company: {
        name: dto.name,
        description: dto.description,
        websiteUrl: dto.websiteUrl,
        headquartersAddress: dto.headquartersAddress,
        companySizeMin: dto.companySizeMin,
        companySizeMax: dto.companySizeMax,
        industries: dto.industries,
      },
    };

    const result = await this.prisma.$transaction(async (tx) => {
      const userLocked = await tx.$queryRaw<Array<{ id: bigint }>>(
        Prisma.sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`,
      );
      if (userLocked.length === 0)
        throw new NotFoundException('Account not found');
      const user = await tx.user.findUnique({
        where: { id: userId },
        include: { userRoles: { include: { role: true } } },
      });
      if (!user) throw new NotFoundException('Account not found');
      if (
        hasRoleAccess(
          user.userRoles.map(({ role }) => role.code),
          'RECRUITER',
        )
      )
        throw new ConflictException('Account is already a recruiter');

      const pending = await tx.roleRequest.findFirst({
        where: { userId, roleCode: 'RECRUITER', status: 'PENDING' },
      });
      if (pending) {
        await tx.$queryRaw<Array<{ id: bigint }>>(
          Prisma.sql`SELECT id FROM role_requests WHERE id = ${pending.id} FOR UPDATE`,
        );
        const updated = await tx.roleRequest.update({
          where: { id: pending.id },
          data: {
            requestData,
            revision: { increment: 1 },
            updatedAt: new Date(),
          },
        });
        return { request: updated, isNew: false, userPublicId: user.publicId };
      }

      const created = await tx.roleRequest.create({
        data: { userId, roleCode: 'RECRUITER', requestData },
      });
      await this.notificationPublisher?.recordEvent(
        {
          eventKey: `recruiter-request/${created.publicId}/submitted`,
          type: 'RECRUITER_ACCESS_REQUESTED',
          actorUserId: userId,
          roleRequestId: created.id,
          payload: {},
        },
        tx,
      );
      return { request: created, isNew: true, userPublicId: user.publicId };
    });

    // Both a new request and a changed pending request alter the account
    // snapshot and the admin review queue.
    await this.realtime.userChanged(result.userPublicId, 'account');
    await this.realtime.adminChanged('recruiter-requests');

    return {
      id: result.request.publicId,
      status: result.request.status,
      company: this.getRecruiterCompanyData(result.request.requestData),
      approvedCompany: null,
      reviewedAt: result.request.reviewedAt,
      decisionReason: result.request.decisionReason,
      createdAt: result.request.createdAt,
    };
  }

  private getRecruiterCompanyData(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return null;
    const company = (value as { company?: unknown }).company;
    return company && typeof company === 'object' && !Array.isArray(company)
      ? company
      : null;
  }
}
