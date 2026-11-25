import { describe, expect, it, jest } from '@jest/globals';
import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { RolesGuard } from './roles.guard';
import type { AppRole } from '../types/role.type';

describe('RolesGuard', () => {
  function createContext(roles?: string[]): ExecutionContext {
    return {
      getHandler: jest.fn(),
      getClass: jest.fn(),

      switchToHttp: () => ({
        getRequest: () => ({
          user: roles
            ? { id: 1n, sessionId: 1n, email: 'user@example.com', roles }
            : undefined,
        }),
      }),
    } as unknown as ExecutionContext;
  }

  it('should allow when no roles are required', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(undefined),
    } as unknown as Reflector;

    const guard = new RolesGuard(reflector);

    expect(guard.canActivate(createContext(['CANDIDATE']))).toBe(true);
  });

  it('should allow matching role', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['RECRUITER']),
    } as unknown as Reflector;

    const guard = new RolesGuard(reflector);

    expect(guard.canActivate(createContext(['RECRUITER']))).toBe(true);
  });

  it('should allow one of multiple roles', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['RECRUITER', 'ADMIN']),
    } as unknown as Reflector;

    const guard = new RolesGuard(reflector);

    expect(guard.canActivate(createContext(['ADMIN']))).toBe(true);
  });

  it('should reject missing role', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['RECRUITER']),
    } as unknown as Reflector;

    const guard = new RolesGuard(reflector);

    expect(() => guard.canActivate(createContext(['CANDIDATE']))).toThrow(
      ForbiddenException,
    );
  });

  it.each([
    ['CANDIDATE', 'CANDIDATE', true],
    ['CANDIDATE', 'RECRUITER', false],
    ['CANDIDATE', 'ADMIN', false],
    ['RECRUITER', 'CANDIDATE', true],
    ['RECRUITER', 'RECRUITER', true],
    ['RECRUITER', 'ADMIN', false],
    ['ADMIN', 'CANDIDATE', true],
    ['ADMIN', 'RECRUITER', true],
    ['ADMIN', 'ADMIN', true],
  ] as const)('%s access to %s is %s', (assigned, required, allowed) => {
    const guard = new RolesGuard({
      getAllAndOverride: () => [required],
    } as unknown as Reflector);
    if (allowed)
      expect(guard.canActivate(createContext([assigned]))).toBe(true);
    else
      expect(() => guard.canActivate(createContext([assigned]))).toThrow(
        'Insufficient permissions',
      );
  });

  it.each([[], ['UNKNOWN']])(
    'rejects roles without capability: %j',
    (...roles) => {
      const guard = new RolesGuard({
        getAllAndOverride: () => ['CANDIDATE'],
      } as unknown as Reflector);
      expect(() => guard.canActivate(createContext(roles as string[]))).toThrow(
        ForbiddenException,
      );
    },
  );

  it('preserves OR semantics and accepts assigned multi-role identities', () => {
    const required: AppRole[] = ['ADMIN', 'CANDIDATE'];
    const guard = new RolesGuard({
      getAllAndOverride: () => required,
    } as unknown as Reflector);
    expect(guard.canActivate(createContext(['CANDIDATE', 'RECRUITER']))).toBe(
      true,
    );
  });

  it('requires a user when role metadata exists', () => {
    const guard = new RolesGuard({
      getAllAndOverride: () => ['CANDIDATE'],
    } as unknown as Reflector);
    expect(() => guard.canActivate(createContext())).toThrow(
      'Authenticated user is required',
    );
  });
});
