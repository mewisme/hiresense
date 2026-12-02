'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { clearServiceWorkerBinding } from './web-push-client';
import type { AppWorkspace, VerificationWatch } from '@hiresense/types';
import { translateApiError, translateError } from '@/i18n/error-registry';

export interface AuthUser {
  id: string;
  email: string;
  avatarUrl: string | null;
  roles: string[];
  workspaces: AppWorkspace[];
}

export interface AuthSession {
  user: AuthUser;
  sessionId: string;
}

export interface RegistrationResponse {
  email: string;
  verificationRequired: true;
  emailSent: boolean;
  verificationWatch?: VerificationWatch;
}

interface ApiErrorBody {
  code?: unknown;
  message?: unknown;
  error?: unknown;
}

const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/$/, '');

// Clean up legacy localStorage token on module load
if (typeof window !== 'undefined') {
  try {
    window.localStorage.removeItem('hiresense.auth');
  } catch {
    // Ignore storage unavailability
  }
}

const authListeners = new Set<() => void>();
let cachedAuthSession: AuthSession | null = null;
let authGeneration = 0;
let refreshPromise: Promise<AuthSession | null> | null = null;
let mePromise: Promise<AuthSession | null> | null = null;
const emailVerificationRequests = new Map<string, Promise<void>>();

function notifyAuthListeners() {
  for (const listener of authListeners) listener();
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string | undefined,
    public readonly messages: readonly string[],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getUserFacingError(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    return translateApiError(
      { status: error.status, code: error.code, messages: error.messages },
      fallback,
    );
  }
  return fallback;
}

// Login, refresh and /me answer { user, sessionId }; the session id is a public identifier used
// only to bind this tab's writes to the session it observed, never a credential.
async function readSessionBody(response: Response): Promise<AuthSession> {
  const body = (await response.json()) as { user?: AuthUser; sessionId?: unknown };
  if (!body.user || typeof body.sessionId !== 'string') {
    throw new ApiError(502, translateError('errors.requestFailed'), undefined, []);
  }
  return { user: body.user, sessionId: body.sessionId };
}

function setCachedSession(session: AuthSession | null): void {
  cachedAuthSession = session;
  notifyAuthListeners();
}

export function getAuthSession(): AuthSession | null {
  return cachedAuthSession;
}

export function useAuthSession(): AuthSession | null {
  useEffect(() => {
    if (!cachedAuthSession) {
      void fetchMe().catch(() => {
        // The route boundary owns unavailable-state feedback; bootstrap must not leak rejections.
      });
    }
  }, []);

  return useSyncExternalStore(
    (onStoreChange) => {
      authListeners.add(onStoreChange);
      return () => {
        authListeners.delete(onStoreChange);
      };
    },
    getAuthSession,
    () => null,
  );
}

export function subscribeAuthSession(listener: () => void): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

export function saveAuthSession(session: AuthSession): void {
  authGeneration += 1;
  setCachedSession(session);
}

export function updateAuthUser(user: Partial<AuthUser>): void {
  const session = getAuthSession();
  if (!session) return;
  setCachedSession({ ...session, user: { ...session.user, ...user } });
}

export function clearAuthSession(): void {
  authGeneration += 1;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem('hiresense.auth');
    } catch {
      // Ignore
    }
  }
  setCachedSession(null);
}

export async function logout(): Promise<void> {
  authGeneration += 1;
  try {
    await apiRequest<void>('/api/auth/logout', { method: 'POST' });
  } finally {
    clearAuthSession();
    void clearServiceWorkerBinding().catch(() => undefined);
  }
}

export async function fetchMe(options: { force?: boolean } = {}): Promise<AuthSession | null> {
  if (typeof window === 'undefined') return null;
  if (!options.force && cachedAuthSession) return cachedAuthSession;
  if (mePromise) return mePromise;

  const currentGen = authGeneration;
  const pending = (async () => {
    try {
      const response = await authenticatedFetch('/api/auth/me');
      if (authGeneration !== currentGen) return getAuthSession();
      if (response.status === 401) {
        clearAuthSession();
        return null;
      }
      if (!response.ok) throw await parseError(response);
      const session = await readSessionBody(response);
      if (authGeneration !== currentGen) return getAuthSession();
      setCachedSession(session);
      return session;
    } catch (error) {
      if (authGeneration !== currentGen) return getAuthSession();
      throw error;
    }
  })().finally(() => {
    if (mePromise === pending) mePromise = null;
  });
  mePromise = pending;
  return pending;
}

async function parseError(response: Response): Promise<ApiError> {
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  const body: ApiErrorBody =
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as ApiErrorBody)
      : {};
  const messages =
    typeof body.message === 'string'
      ? [body.message]
      : Array.isArray(body.message) && body.message.every((item) => typeof item === 'string')
        ? (body.message as string[])
        : [];
  const message =
    typeof body.message === 'string'
      ? body.message
      : messages.length > 0
        ? messages.join(', ')
        : typeof body.error === 'string'
          ? body.error
          : translateError('errors.requestFailed');
  const code = typeof body.code === 'string' ? body.code : undefined;
  return new ApiError(response.status, message, code, messages);
}

const REFRESH_LOCK_NAME = 'hiresense-refresh';
const REFRESH_CONFLICT_CODE = 'AUTH_REFRESH_CONFLICT';
const SESSION_CHANGED_CODE = 'AUTH_SESSION_CHANGED';
const EXPECTED_SESSION_HEADER = 'X-HireSense-Expected-Session';

type MeProbe = { kind: 'ok'; session: AuthSession } | { kind: 'unauthorized' };

// Raw credentialed identity probe. It deliberately bypasses authenticatedFetch/fetchMe so a
// recovery check can never recurse into the refresh owner. Non-401 failures throw (unavailable).
async function probeMe(): Promise<MeProbe> {
  const response = await fetch(`${API_BASE_URL}/api/auth/me`, {
    credentials: 'include',
    cache: 'no-store',
  });
  if (response.status === 401) return { kind: 'unauthorized' };
  if (!response.ok) throw await parseError(response);
  return { kind: 'ok', session: await readSessionBody(response) };
}

function adoptProbedUser(session: AuthSession, generation: number): AuthSession | null {
  if (authGeneration !== generation) return getAuthSession();
  setCachedSession(session);
  return session;
}

async function postRefresh(generation: number): Promise<AuthSession | null> {
  const response = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
  });
  if (authGeneration !== generation) return getAuthSession();
  if (response.status === 401) {
    // Genuine refresh rejection: clear local auth only when the identity probe agrees.
    const probe = await probeMe();
    if (authGeneration !== generation) return getAuthSession();
    if (probe.kind === 'ok') return adoptProbedUser(probe.session, generation);
    clearAuthSession();
    return null;
  }
  if (response.status === 409) {
    const conflict = await parseError(response);
    if (authGeneration !== generation) return getAuthSession();
    if (conflict.code !== REFRESH_CONFLICT_CODE) throw conflict;
    // Another tab/request won the rotation. Its cookies may already be present.
    const probe = await probeMe();
    if (authGeneration !== generation) return getAuthSession();
    if (probe.kind === 'ok') return adoptProbedUser(probe.session, generation);
    throw conflict;
  }
  if (!response.ok) throw await parseError(response);
  const session = await readSessionBody(response);
  if (authGeneration !== generation) return getAuthSession();
  return adoptProbedUser(session, generation);
}

async function refreshInsideLock(generation: number): Promise<AuthSession | null> {
  // Another tab may have rotated cookies while this tab waited for the lock.
  try {
    const probe = await probeMe();
    if (authGeneration !== generation) return getAuthSession();
    if (probe.kind === 'ok') return adoptProbedUser(probe.session, generation);
  } catch {
    // An unavailable probe is not evidence of a usable session; fall through to the refresh.
  }
  return postRefresh(generation);
}

async function performRefresh(): Promise<AuthSession | null> {
  const generation = authGeneration;
  try {
    if (typeof navigator !== 'undefined' && navigator.locks) {
      return await navigator.locks.request(REFRESH_LOCK_NAME, () => refreshInsideLock(generation));
    }
    return await postRefresh(generation);
  } catch (error) {
    if (authGeneration !== generation) return getAuthSession();
    throw error;
  }
}

function refreshSession(): Promise<AuthSession | null> {
  if (refreshPromise) return refreshPromise;
  const pending = performRefresh().finally(() => {
    if (refreshPromise === pending) refreshPromise = null;
  });
  refreshPromise = pending;
  return pending;
}

export async function refreshAuthSession(): Promise<AuthSession | null> {
  return refreshSession();
}

export async function login(email: string, password: string): Promise<AuthSession> {
  authGeneration += 1;
  const currentGen = authGeneration;
  const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw await parseError(response);
  const session = await readSessionBody(response);
  if (authGeneration === currentGen) {
    setCachedSession(session);
  }
  return session;
}

export interface DevAccount {
  email: string;
  role: string;
  password: string;
}

export async function getDevAccounts(): Promise<DevAccount[]> {
  const response = await fetch(`${API_BASE_URL}/api/auth/dev-accounts`, {
    credentials: 'include',
  });
  if (!response.ok) return [];
  return response.json() as Promise<DevAccount[]>;
}

export async function register(email: string): Promise<RegistrationResponse> {
  const response = await fetch(`${API_BASE_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email }),
  });
  if (!response.ok) throw await parseError(response);
  return response.json() as Promise<RegistrationResponse>;
}

export function verifyEmail(token: string, password: string): Promise<void> {
  const existing = emailVerificationRequests.get(token);
  if (existing) return existing;
  const request = (async () => {
    const response = await fetch(`${API_BASE_URL}/api/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ token, password }),
    });
    if (!response.ok) throw await parseError(response);
  })().finally(() => {
    if (emailVerificationRequests.get(token) === request) emailVerificationRequests.delete(token);
  });
  emailVerificationRequests.set(token, request);
  return request;
}

export async function resendEmailVerification(email: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/auth/resend-verification`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email }),
  });
  if (!response.ok) throw await parseError(response);
}

const MUTATING_METHODS: Record<string, true> = { POST: true, PATCH: true, PUT: true, DELETE: true };

interface SessionSnapshot {
  sessionId: string;
  userId: string;
  generation: number;
}

function snapshotSession(): SessionSnapshot | null {
  const session = cachedAuthSession;
  if (!session?.sessionId) return null;
  return { sessionId: session.sessionId, userId: session.user.id, generation: authGeneration };
}

function snapshotIsCurrent(snapshot: SessionSnapshot): boolean {
  const session = cachedAuthSession;
  return (
    session !== null &&
    session.sessionId === snapshot.sessionId &&
    session.user.id === snapshot.userId &&
    authGeneration === snapshot.generation
  );
}

async function authenticatedFetch(
  path: string,
  init: RequestInit = {},
  retry = true,
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  // A mutation is bound to the session this tab believed it was acting under; the API rejects it
  // if another tab has since switched the shared cookie to a different session.
  const mutating = (init.method ?? 'GET').toUpperCase() in MUTATING_METHODS;
  const snapshot = mutating ? snapshotSession() : null;
  if (snapshot) headers.set(EXPECTED_SESSION_HEADER, snapshot.sessionId);

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
    credentials: 'include',
    cache: 'no-store',
  });
  if (response.status === 401 && retry) {
    const next = await refreshSession();
    if (next) {
      // Replaying a write is only safe when the identity is provably the one that issued it.
      if (mutating && (!snapshot || !snapshotIsCurrent(snapshot))) return response;
      return authenticatedFetch(path, init, false);
    }
  }
  if (snapshot && response.status === 409) {
    const body = (await response
      .clone()
      .json()
      .catch(() => null)) as ApiErrorBody | null;
    if (body?.code === SESSION_CHANGED_CODE) {
      void fetchMe({ force: true }).catch(() => undefined);
    }
  }
  return response;
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await authenticatedFetch(path, init);
  if (!response.ok) throw await parseError(response);
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text || text.trim() === '') return undefined as T;
  return JSON.parse(text) as T;
}

// Credentialed request that never enters the refresh/retry path. For anonymous endpoints
// (realtime verification) where a 401 is a final answer and must not touch the session.
export async function publicApiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
    credentials: 'include',
    cache: 'no-store',
  });
  if (!response.ok) throw await parseError(response);
  const text = await response.text();
  return (text.trim() === '' ? undefined : JSON.parse(text)) as T;
}

export async function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  return apiRequest<T>(path, { method: 'POST', body: formData });
}

export async function apiBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  const response = await authenticatedFetch(path, init);
  if (!response.ok) throw await parseError(response);
  return response.blob();
}

export function hasWorkspaceAccess(session: AuthSession | null, workspace: AppWorkspace): boolean {
  return session?.user.workspaces?.includes(workspace) ?? false;
}

export async function requestPasswordReset(email: string): Promise<void> {
  await publicApiRequest<unknown>('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function resetPassword(token: string, password: string): Promise<void> {
  await publicApiRequest<unknown>('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, password }),
  });
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await apiRequest<unknown>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}
