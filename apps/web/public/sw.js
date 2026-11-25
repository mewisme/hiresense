// HireSense Web Push Service Worker

const DB_NAME = 'hiresense-push';
const DB_VERSION = 1;
const STORE_NAME = 'bindings';

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getStoredBindingId() {
  try {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get('current');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function setStoredBindingId(bindingId) {
  try {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(bindingId, 'current');
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Non-critical store error
  }
}

async function clearStoredBindingId() {
  try {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete('current');
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Non-critical delete error
  }
}

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SET_BINDING_ID' && event.data.bindingId) {
    event.waitUntil(setStoredBindingId(event.data.bindingId));
  } else if (event.data.type === 'CLEAR_BINDING') {
    event.waitUntil(
      (async () => {
        await clearStoredBindingId();
        const notifications = await self.registration.getNotifications();
        for (const notif of notifications) {
          if (notif.tag && notif.tag.startsWith('hiresense-')) {
            notif.close();
          }
        }
      })(),
    );
  }
});

self.addEventListener('push', (event) => {
  if (!event.data) return;

  event.waitUntil(
    (async () => {
      let payload;
      try {
        payload = event.data.json();
      } catch {
        return;
      }

      if (!payload || !payload.bindingId) return;

      // Verify bindingId against currently logged-in account
      const storedBinding = await getStoredBindingId();
      if (!storedBinding || storedBinding !== payload.bindingId) {
        // Discard push intended for another user / stale session
        return;
      }

      // Check expiration
      if (payload.expiresAt && Date.now() > new Date(payload.expiresAt).getTime()) {
        return;
      }

      const title = payload.title || 'HireSense';
      const options = {
        body: payload.body || 'Bạn có thông báo mới',
        tag: payload.tag || 'hiresense-default',
        icon: '/icon-192.png',
        badge: '/badge-monochrome.png',
        data: {
          targetPath: payload.targetPath || '/',
        },
      };

      await self.registration.showNotification(title, options);
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  let targetPath = event.notification.data?.targetPath || '/';
  // Ensure targetPath is a relative same-origin path
  if (!targetPath.startsWith('/') || targetPath.startsWith('//') || targetPath.includes('\\')) {
    targetPath = '/';
  }

  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          await client.focus();
          if ('navigate' in client) {
            await client.navigate(targetUrl);
          }
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })(),
  );
});
