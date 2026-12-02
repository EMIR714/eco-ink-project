// Service worker: позволяет установить приложение и открыть его без интернета.
// Стратегия «сначала сеть»: после деплоя пользователи сразу получают новую версию,
// а кэш используется только когда сети нет.
const CACHE = 'esiya-v1';
const SHELL = [
    './',
    './index.html',
    './style.css',
    './i18n.js',
    './app.js',
    './manifest.webmanifest',
    './icons/icon.svg',
    './icons/icon-192.png',
    './icons/icon-512.png',
];

self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
    self.skipWaiting();
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    );
    self.clients.claim();
});

self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    // Карту, данные о воздухе и CDN не кэшируем: они должны быть свежими.
    if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

    event.respondWith(
        fetch(event.request)
            .then(response => {
                const copy = response.clone();
                caches.open(CACHE).then(cache => cache.put(event.request, copy));
                return response;
            })
            .catch(() => caches.match(event.request).then(hit => hit || caches.match('./index.html')))
    );
});
