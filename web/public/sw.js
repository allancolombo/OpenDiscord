/*
 * Service worker do Concord (I1): deixa o app instalável, abrindo rápido e recebendo notificações.
 * - A API, o tempo real e os arquivos enviados nunca passam pelo cache.
 * - /assets/* (nomes com hash) vêm do cache primeiro.
 * - A página em si vem da rede; sem rede, usa a última cópia guardada.
 * - Push: mostra a notificação que o servidor mandou (mensagem nova, amigo entrou na call),
 *   mesmo com o app fechado; tocar nela abre o app no canal certo.
 * Registrado como /sw.js?dev no `npm run dev`: aí só cuida das notificações (o cache
 * atrapalharia o recarregamento do Vite).
 */
// v4: notificações push. Trocar a versão descarta o que estava guardado.
const CACHE = 'opendiscord-v4';
const SHELL = ['/', '/manifest.webmanifest', '/favicon.png', '/icon-192.png', '/badge-96.png'];
const DEV = new URL(self.location.href).searchParams.has('dev');

self.addEventListener('install', (event) => {
  if (DEV) {
    event.waitUntil(self.skipWaiting());
    return;
  }
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => DEV || k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (DEV) return;
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/').then((r) => r || Response.error())),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Ícones e afins: cache, atualizando em segundo plano.
  event.respondWith(
    caches.match(req).then((hit) => {
      const fresh = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => hit || Response.error());
      return hit || fresh;
    }),
  );
});

// --- Notificações -------------------------------------------------------------------

/** Endereço que abre o app já no lugar certo (quando não há janela aberta). */
function urlFor(open) {
  if (!open || !open.serverId) return '/';
  if (open.channelId && open.messageId) {
    return `/m/${encodeURIComponent(open.serverId)}/${encodeURIComponent(open.channelId)}/${open.messageId}`;
  }
  const target = open.channelId ? `${open.serverId}:${open.channelId}` : open.serverId;
  return `/?abrir=${encodeURIComponent(target)}`;
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Concord', body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Alguém está com o app na tela agora: o próprio app já avisou.
      if (windows.some((w) => w.visibilityState === 'visible' && w.focused)) return;
      await self.registration.showNotification(data.title || 'Concord', {
        body: data.body || '',
        icon: data.icon || '/icon-192.png',
        badge: '/badge-96.png',
        tag: data.tag || undefined,
        // Mesma etiqueta (mesmo canal / mesmo amigo): substitui a anterior, mas avisa de novo.
        renotify: !!data.tag,
        timestamp: Date.now(),
        // Do próprio Concord: fica na tela até a pessoa agir, com vibração e botão próprios.
        ...(data.special
          ? { requireInteraction: true, vibrate: [120, 60, 120, 60, 320], actions: [{ action: 'open', title: 'Ver mensagem' }] }
          : {}),
        data: { open: data.open || null },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const open = (event.notification.data && event.notification.data.open) || null;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const win =
        windows.find((w) => w.focused) || windows.find((w) => w.visibilityState === 'visible') || windows[0];
      if (win) {
        try {
          await win.focus();
        } catch {
          /* alguns navegadores só deixam focar a partir do clique: segue */
        }
        if (open) win.postMessage({ type: 'concord:open', open });
        return;
      }
      await self.clients.openWindow(urlFor(open));
    })(),
  );
});
