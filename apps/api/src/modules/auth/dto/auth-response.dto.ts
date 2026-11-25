import type { AppWorkspace } from '@hiresense/types';

export interface AuthUserResponse {
  id: string;
  email: string;
  avatarUrl: string | null;
  roles: string[];
  workspaces: AppWorkspace[];
}

export interface AuthSessionResponse {
  user: AuthUserResponse;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;

  tokenType: 'Bearer';

  accessTokenExpiresIn: number;
  refreshTokenExpiresIn: number;

  user: AuthUserResponse;
}
