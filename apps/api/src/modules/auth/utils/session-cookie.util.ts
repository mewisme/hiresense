import type { Response } from 'express';
import { isLocalEnvironment } from '../../../config/app.config';

export const ACCESS_COOKIE = 'hiresense.access';
export const REFRESH_COOKIE = 'hiresense.refresh';

export function isSecureCookies(): boolean {
  return !isLocalEnvironment();
}

export function parseCookieHeader(
  header: string | string[] | undefined,
): Record<string, string> {
  const raw = Array.isArray(header) ? header.join('; ') : (header ?? '');
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

export function getAccessTokenFromRequest(request: {
  headers: Record<string, string | string[] | undefined>;
}): string | undefined {
  const authorization = request.headers['authorization'];
  if (typeof authorization === 'string') {
    const [type, token] = authorization.split(' ');
    if (type === 'Bearer' && token) return token;
  }
  return (
    parseCookieHeader(request.headers['cookie'])[ACCESS_COOKIE] || undefined
  );
}

export function getRefreshTokenFromRequest(request: {
  headers: Record<string, string | string[] | undefined>;
}): string | undefined {
  const authorization = request.headers['authorization'];
  if (typeof authorization === 'string') {
    const [type, token] = authorization.split(' ');
    if (type === 'Bearer' && token) return token;
  }
  return (
    parseCookieHeader(request.headers['cookie'])[REFRESH_COOKIE] || undefined
  );
}

export interface SessionCookiePayload {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresIn: number;
}

export function setSessionCookies(
  res: Response,
  tokens: SessionCookiePayload,
): void {
  const secure = isSecureCookies();
  res.cookie(ACCESS_COOKIE, tokens.accessToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: tokens.accessTokenExpiresIn * 1000,
  });
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: tokens.refreshTokenExpiresIn * 1000,
  });
}

export function clearSessionCookies(res: Response): void {
  const secure = isSecureCookies();
  res.cookie(ACCESS_COOKIE, '', {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });
  res.cookie(REFRESH_COOKIE, '', {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: 0,
    expires: new Date(0),
  });
}
