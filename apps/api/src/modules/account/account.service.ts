import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { FileStorageService } from '../files/file-storage.service';
import { UsersService } from '../users/users.service';

const AVATAR_MAX_BYTES = 10 * 1024 * 1024;
const AVATAR_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly fileStorageService: FileStorageService,
  ) {}

  async get(userId: bigint) {
    const user = await this.usersService.findById(userId);
    const recruiterRequest = await this.prisma.roleRequest.findFirst({
      where: { userId, roleCode: 'RECRUITER' },
      orderBy: { createdAt: 'desc' },
    });
    return {
      id: user.publicId,
      email: user.email,
      emailVerified: user.emailVerifiedAt !== null,
      avatarUrl: user.avatarUrl,
      roles: user.userRoles.map(({ role }) => role.code),
      recruiterRequest: recruiterRequest
        ? {
            id: recruiterRequest.publicId,
            status: recruiterRequest.status,
            createdAt: recruiterRequest.createdAt,
          }
        : null,
    };
  }

  async uploadAvatar(userId: bigint, file: Express.Multer.File) {
    const extension = AVATAR_EXTENSIONS[file.mimetype];
    if (!extension)
      throw new BadRequestException('Avatar must be JPEG, PNG, or WebP');
    if (file.size <= 0) throw new BadRequestException('Avatar file is empty');
    if (file.size > AVATAR_MAX_BYTES)
      throw new BadRequestException('Avatar must not exceed 10 MB');

    const user = await this.usersService.findById(userId);
    const objectKey = `${user.publicId}-${Date.now()}.${extension}`;
    const stored = await this.fileStorageService.storeDirect({
      bucket: 'avatars',
      objectKey,
      originalFilename: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: BigInt(file.size),
      uploadedByUserId: userId,
      content: Readable.from(file.buffer),
    });
    if (!stored.url) {
      await this.fileStorageService.delete(stored.fileObject.id);
      throw new InternalServerErrorException(
        'Storage provider did not return an avatar CDN URL',
      );
    }

    await this.usersService.updateAvatar(
      userId,
      stored.fileObject.id,
      stored.url,
    );
    if (
      user.avatarFileObjectId &&
      user.avatarFileObjectId !== stored.fileObject.id
    ) {
      try {
        await this.fileStorageService.delete(user.avatarFileObjectId);
      } catch {
        // Best-effort cleanup; new avatar is already active.
      }
    }
    return { avatarUrl: stored.url };
  }

  async requestRecruiter(userId: bigint) {
    const user = await this.usersService.findById(userId);
    if (user.userRoles.some(({ role }) => role.code === 'RECRUITER'))
      throw new ConflictException('Account is already a recruiter');

    const pending = await this.prisma.roleRequest.findFirst({
      where: { userId, roleCode: 'RECRUITER', status: 'PENDING' },
    });
    const request =
      pending ??
      (await this.prisma.roleRequest.create({
        data: { userId, roleCode: 'RECRUITER' },
      }));
    return {
      id: request.publicId,
      status: request.status,
      createdAt: request.createdAt,
    };
  }
}
