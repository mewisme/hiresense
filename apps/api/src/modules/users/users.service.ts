import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';

import type { Prisma } from '../../generated/prisma/client';
import { Prisma as PrismaNamespace } from '../../generated/prisma/client';
import { getAccessibleWorkspaces } from '../auth/utils/role.util';

import { UsersRepository } from './repositories/users.repository';

export type UserWithRoles = NonNullable<
  Awaited<ReturnType<UsersRepository['findById']>>
>;

@Injectable()
export class UsersService {
  constructor(private readonly usersRepository: UsersRepository) {}

  findByEmail(email: string) {
    return this.usersRepository.findByEmail(email);
  }

  async findById(id: bigint): Promise<UserWithRoles> {
    const user = await this.usersRepository.findById(id);

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async findByPublicId(publicId: string): Promise<UserWithRoles> {
    const user = await this.usersRepository.findByPublicId(publicId);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async createIdentity(
    input: {
      email: string;
      passwordHash: string;
      roleCode: 'CANDIDATE' | 'RECRUITER';
      status?: string;
    },
    tx: Prisma.TransactionClient,
  ): Promise<UserWithRoles> {
    const role = await this.usersRepository.findRoleByCode(input.roleCode, tx);

    if (!role) {
      throw new InternalServerErrorException(
        `Role ${input.roleCode} has not been seeded`,
      );
    }

    try {
      const user = await this.usersRepository.create(
        {
          email: input.email,
          passwordHash: input.passwordHash,
          status: input.status,
        },
        tx,
      );

      await this.usersRepository.assignRole(
        {
          userId: user.id,
          roleId: role.id,
        },
        tx,
      );

      const createdUser = await this.usersRepository.findById(user.id, tx);

      if (!createdUser) {
        throw new InternalServerErrorException(
          'User was created but could not be loaded',
        );
      }

      return createdUser;
    } catch (error) {
      if (
        error instanceof PrismaNamespace.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Email is already registered');
      }

      throw error;
    }
  }

  lockById(id: bigint, tx: Prisma.TransactionClient) {
    return this.usersRepository.lockById(id, tx);
  }

  findByIdInTransaction(id: bigint, tx: Prisma.TransactionClient) {
    return this.usersRepository.findById(id, tx);
  }

  activateVerified(
    id: bigint,
    passwordHash: string,
    tx: Prisma.TransactionClient,
  ) {
    return this.usersRepository.activateVerified(id, passwordHash, tx);
  }

  setPasswordForActive(
    id: bigint,
    passwordHash: string,
    tx: Prisma.TransactionClient,
  ) {
    return this.usersRepository.setPasswordForActive(id, passwordHash, tx);
  }

  recordLogin(id: bigint, at: Date, tx: Prisma.TransactionClient) {
    return this.usersRepository.recordLogin(id, at, tx);
  }

  lockAvatarOwnerById(id: bigint, tx: Prisma.TransactionClient) {
    return this.usersRepository.lockAvatarOwnerById(id, tx);
  }

  updateAvatar(
    id: bigint,
    avatarFileObjectId: bigint,
    avatarUrl: string,
    tx: Prisma.TransactionClient,
  ) {
    return this.usersRepository.updateAvatar(
      id,
      avatarFileObjectId,
      avatarUrl,
      tx,
    );
  }

  toPublicIdentity(user: UserWithRoles) {
    const roles = user.userRoles.map(({ role }) => role.code);
    return {
      id: user.publicId,
      email: user.email,
      avatarUrl: user.avatarUrl,
      roles,
      workspaces: getAccessibleWorkspaces(roles),
    };
  }
}
