export type TokenType = 'access' | 'refresh' | 'preview';

export interface TokenPayload {
  sub: string;
  sid: string;
  typ: TokenType;
  jti: string;

  iat?: number;
  exp?: number;
}

export interface PreviewTokenPayload {
  typ: 'preview';
  sub: string;
  candidateId: string;
  resumeId: string;
  versionId: string;
  jti: string;

  iat?: number;
  exp?: number;
}
