import { AppRole } from './role.type';

export interface AuthenticatedUser {
  id: bigint;
  publicId: string;
  sessionId: bigint;
  sessionPublicId: string;
  email: string;
  roles: AppRole[];
}
