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
  /** Public id of the current session (never a credential). */
  sessionId: string;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;

  tokenType: 'Bearer';

  accessTokenExpiresIn: number;
  refreshTokenExpiresIn: number;

  sessionId: string;

  user: AuthUserResponse;
}
