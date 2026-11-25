import { apiRequest } from './api-client';

export function isPushSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function getPushPermission(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

export async function hashEndpoint(endpoint: string): Promise<string> {
  const enc = new TextEncoder();
  const hashBuffer = await crypto.subtle.digest('SHA-256', enc.encode(endpoint));
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function toBase64Url(buffer: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function getExistingSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  if (!registration) return null;
  return registration.pushManager.getSubscription();
}

export async function subscribeDeviceToPush(vapidPublicKey: string): Promise<{
  subscription: {
    endpoint: string;
    expirationTime: number | null;
    keys: { p256dh: string; auth: string };
  };
  nativeSubscription: PushSubscription;
}> {
  if (!isPushSupported()) {
    throw new Error('Push notifications are not supported by this browser');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted');
  }

  const registration =
    (await navigator.serviceWorker.getRegistration('/')) ||
    (await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }));

  await navigator.serviceWorker.ready;

  let native = await registration.pushManager.getSubscription();
  if (native) {
    // Unsubscribe existing native subscription if any stale key was bound
    await native.unsubscribe().catch(() => undefined);
  }

  const convertedKey = urlBase64ToUint8Array(vapidPublicKey);
  native = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: convertedKey,
  });

  const rawP256dh = native.getKey('p256dh');
  const rawAuth = native.getKey('auth');
  if (!rawP256dh || !rawAuth) {
    await native.unsubscribe().catch(() => undefined);
    throw new Error('Unable to extract subscription keys');
  }

  const p256dh = toBase64Url(rawP256dh);
  const auth = toBase64Url(rawAuth);

  return {
    subscription: {
      endpoint: native.endpoint,
      expirationTime: native.expirationTime,
      keys: { p256dh, auth },
    },
    nativeSubscription: native,
  };
}

export async function notifyServiceWorkerBinding(bindingId: string): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration('/');
  if (registration?.active) {
    registration.active.postMessage({ type: 'SET_BINDING_ID', bindingId });
  }
}

export async function clearServiceWorkerBinding(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration('/');
  if (registration?.active) {
    registration.active.postMessage({ type: 'CLEAR_BINDING' });
  }
  const native = await registration?.pushManager.getSubscription();
  if (native) {
    await native.unsubscribe().catch(() => undefined);
  }
}
