'use client';

import { useSyncExternalStore } from 'react';

export interface AuthUser {
  id: string;
  email: string;
  avatarUrl: string | null;
  roles: string[];
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  accessTokenExpiresIn: number;
  refreshTokenExpiresIn: number;
  user: AuthUser;
}

export interface RegistrationResponse {
  email: string;
  verificationRequired: true;
  emailSent: boolean;
}

interface ApiErrorBody {
  message?: string | string[];
  error?: string;
}

const AUTH_STORAGE_KEY = 'hiresense.auth';
const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(
  /\/$/,
  '',
);

const authListeners = new Set<() => void>();
let cachedAuthRaw: string | null | undefined;
let cachedAuthSession: AuthSession | null = null;
let refreshPromise: Promise<AuthSession | null> | null = null;
const emailVerificationRequests = new Map<string, Promise<void>>();

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function notifyAuthListeners() {
  for (const listener of authListeners) listener();
}

function readAuthSession(): AuthSession | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
  if (raw === cachedAuthRaw) return cachedAuthSession;
  cachedAuthRaw = raw;
  if (!raw) {
    cachedAuthSession = null;
    return null;
  }
  try {
    cachedAuthSession = JSON.parse(raw) as AuthSession;
    return cachedAuthSession;
  } catch {
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
    cachedAuthRaw = null;
    cachedAuthSession = null;
    return null;
  }
}

export function getAuthSession(): AuthSession | null {
  return readAuthSession();
}

/** Safe for SSR: server + first hydrate paint are null; client then reads localStorage. */
export function useAuthSession(): AuthSession | null {
  return useSyncExternalStore(
    (onStoreChange) => {
      authListeners.add(onStoreChange);
      return () => {
        authListeners.delete(onStoreChange);
      };
    },
    readAuthSession,
    () => null,
  );
}

export function saveAuthSession(session: AuthSession) {
  const raw = JSON.stringify(session);
  window.localStorage.setItem(AUTH_STORAGE_KEY, raw);
  cachedAuthRaw = raw;
  cachedAuthSession = session;
  notifyAuthListeners();
}

export function updateAuthUser(user: Partial<AuthUser>) {
  const session = getAuthSession();
  if (!session) return;
  saveAuthSession({ ...session, user: { ...session.user, ...user } });
}

export function clearAuthSession() {
  if (typeof window !== 'undefined') window.localStorage.removeItem(AUTH_STORAGE_KEY);
  cachedAuthRaw = null;
  cachedAuthSession = null;
  notifyAuthListeners();
}

export async function logout() {
  try {
    await apiRequest<void>('/api/auth/logout', { method: 'POST' });
  } finally {
    clearAuthSession();
  }
}

async function parseError(response: Response) {
  let body: ApiErrorBody | null = null;
  try {
    body = (await response.json()) as ApiErrorBody;
  } catch {}
  const message = Array.isArray(body?.message)
    ? body.message.join(', ')
    : (body?.message ?? body?.error ?? `Request failed with status ${response.status}`);
  return new ApiError(response.status, message);
}

async function performRefresh(session: AuthSession): Promise<AuthSession | null> {
  const response = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: session.refreshToken }),
  });
  if (!response.ok) {
    if (getAuthSession()?.refreshToken === session.refreshToken) clearAuthSession();
    return null;
  }
  const next = (await response.json()) as AuthSession;
  saveAuthSession(next);
  return next;
}

function refreshSession(session: AuthSession): Promise<AuthSession | null> {
  if (refreshPromise) return refreshPromise;
  const pending = performRefresh(session).finally(() => {
    if (refreshPromise === pending) refreshPromise = null;
  });
  refreshPromise = pending;
  return pending;
}

export async function refreshAuthSession() {
  const session = getAuthSession();
  return session ? refreshSession(session) : null;
}

export async function login(email: string, password: string) {
  const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw await parseError(response);
  const session = (await response.json()) as AuthSession;
  saveAuthSession(session);
  return session;
}

export async function register(email: string, password: string) {
  const response = await fetch(`${API_BASE_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw await parseError(response);
  return response.json() as Promise<RegistrationResponse>;
}

export function verifyEmail(token: string) {
  const existing = emailVerificationRequests.get(token);
  if (existing) return existing;
  const request = (async () => {
    const response = await fetch(`${API_BASE_URL}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    if (!response.ok) throw await parseError(response);
  })().finally(() => {
    if (emailVerificationRequests.get(token) === request) emailVerificationRequests.delete(token);
  });
  emailVerificationRequests.set(token, request);
  return request;
}

export async function resendEmailVerification(email: string) {
  const response = await fetch(`${API_BASE_URL}/api/auth/resend-verification`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!response.ok) throw await parseError(response);
}

async function authenticatedFetch(path: string, init: RequestInit = {}, retry = true) {
  const session = getAuthSession();
  const headers = new Headers(init.headers);
  if (session) headers.set('Authorization', `${session.tokenType} ${session.accessToken}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers, cache: 'no-store' });
  if (response.status === 401 && retry && session) {
    const next = await refreshSession(session);
    if (next) return authenticatedFetch(path, init, false);
  }
  return response;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await authenticatedFetch(path, init);
  if (!response.ok) throw await parseError(response);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  return apiRequest<T>(path, { method: 'POST', body: formData });
}

export async function apiBlob(path: string) {
  const response = await authenticatedFetch(path);
  if (!response.ok) throw await parseError(response);
  return response.blob();
}

export function hasRole(session: AuthSession | null, role: string) {
  return !!session?.user.roles.includes(role);
}
