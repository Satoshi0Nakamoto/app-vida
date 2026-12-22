// Service Worker PWA App VIDA — Intercepta Web Share Target (PDF SEFAZ / Fotos / Links) sem salvar em pastas
const CACHE_SHARE = 'vida-share-target-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname === '/share-target-nota' && event.request.method === 'POST') {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const arquivo = formData.get('arquivo');
          const texto = String(formData.get('text') || '');
          const link = String(formData.get('url') || '');
          const cache = await caches.open(CACHE_SHARE);

          if (arquivo && typeof arquivo.arrayBuffer === 'function') {
            const buf = await arquivo.arrayBuffer();
            await cache.put(
              '/__vida_shared_file__',
              new Response(buf, {
                headers: {
                  'Content-Type': arquivo.type || 'application/octet-stream',
                  'X-File-Name': encodeURIComponent(arquivo.name || 'nota.pdf'),
                },
              })
            );
          } else if (texto || link) {
            await cache.put(
              '/__vida_shared_text__',
              new Response(JSON.stringify({ texto, link }), {
                headers: { 'Content-Type': 'application/json' },
              })
            );
          }
        } catch {
          // fallback silencioso
        }
        return Response.redirect('/?nota_compartilhada=1', 303);
      })()
    );
  }
});
