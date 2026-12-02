import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { Prisma } from '../../../generated/prisma/client';

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  findByEmail(email: string, db: DbClient = this.prisma) {
    return db.user.findUnique({
      where: { email },
      include: {
        userRoles: {
          include: {
            role: true,
          },
        },
      },
    });
  }

  findById(id: bigint, db: DbClient = this.prisma) {
    return db.user.findUnique({
      where: { id },
      include: {
        userRoles: {
          include: {
            role: true,
          },
        },
      },
    });
  }

  findByPublicId(publicId: string, db: DbClient = this.prisma) {
    return db.user.findUnique({
      where: { publicId },
      include: { userRoles: { include: { role: true } } },
    });
  }

  findRoleByCode(code: string, db: DbClient = this.prisma) {
    return db.role.findUnique({
      where: { code },
    });
  }

  create(
    data: {
      email: string;
      passwordHash: string;
      status?: string;
    },
    db: DbClient = this.prisma,
  ) {
    return db.user.create({
      data: {
        email: data.email,
        passwordHash: data.passwordHash,
        status: data.status ?? 'ACTIVE',
      },
    });
  }

  /** Locks the user row; every identity-state transition takes this first. */
  async lockById(id: bigint, tx: Prisma.TransactionClient): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ id: bigint }>>(
      Prisma.sql`SELECT id FROM users WHERE id = ${id} FOR UPDATE`,
    );
    return rows.length === 1;
  }

  /** Verifies the email and sets the first password in one conditional write. */
  activateVerified(
    id: bigint,
    passwordHash: string,
    db: Prisma.TransactionClient,
  ): Promise<{ count: number }> {
    return db.user.updateMany({
      where: { id, status: 'PENDING_VERIFICATION', deletedAt: null },
      data: { passwordHash, status: 'ACTIVE', emailVerifiedAt: new Date() },
    });
  }

  /** Replaces the password of an active, undeleted account in one conditional write. */
  setPasswordForActive(
    id: bigint,
    passwordHash: string,
    db: Prisma.TransactionClient,
  ): Promise<{ count: number }> {
    return db.user.updateMany({
      where: { id, status: 'ACTIVE', deletedAt: null },
      data: { passwordHash },
    });
  }

  recordLogin(id: bigint, at: Date, db: Prisma.TransactionClient) {
    return db.user.update({ where: { id }, data: { lastLoginAt: at } });
  }

  async lockAvatarOwnerById(
    id: bigint,
    tx: Prisma.TransactionClient,
  ): Promise<{ id: bigint; avatarFileObjectId: bigint | null } | null> {
    const rows = await tx.$queryRaw<
      Array<{ id: bigint; avatarFileObjectId: bigint | null }>
    >(
      Prisma.sql`SELECT id, avatar_file_object_id AS "avatarFileObjectId" FROM users WHERE id = ${id} FOR UPDATE`,
    );
    return rows[0] ?? null;
  }

  updateAvatar(
    id: bigint,
    avatarFileObjectId: bigint,
    avatarUrl: string,
    db: DbClient = this.prisma,
  ) {
    return db.user.update({
      where: { id },
      data: { avatarFileObjectId, avatarUrl },
    });
  }

  assignRole(
    data: {
      userId: bigint;
      roleId: bigint;
    },
    db: DbClient = this.prisma,
  ) {
    return db.userRole.create({
      data: {
        userId: data.userId,
        roleId: data.roleId,
      },
    });
  }
}
