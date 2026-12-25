// ⚙️ 머신카드 Service Worker v6.5
const CACHE_NAME = 'machine-card-v145';
const STATIC_CACHE = 'machine-card-static-v145';

// 캐시할 파일 목록
const CACHE_FILES = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-72x72.png',
  './icons/icon-96x96.png',
  './icons/icon-128x128.png',
  './icons/icon-144x144.png',
  './icons/icon-152x152.png',
  './icons/icon-192x192.png',
  './icons/icon-384x384.png',
  './icons/icon-512x512.png',
  './icons/company-logo.png',
];

// ── 설치 ──
const SW_VERSION = parseInt(STATIC_CACHE.split('-v')[1], 10);

self.addEventListener('install', event => {
  console.log('[SW] 설치 중...');
  event.waitUntil(
    // 이 기기에 이미 더 새 버전이 깔려 있으면 설치하지 않는다 — GitHub Pages가 잠깐 옛 sw.js를 주면
    // 옛 버전이 '업데이트'로 깔리고, 다시 새 버전이 깔리는 일이 반복돼 업데이트 배너가 계속 뜨던 문제 방지
    caches.keys().then(keys => {
      const newer = keys.some(k => k.startsWith('machine-card-static-v') && parseInt(k.split('-v')[1], 10) > SW_VERSION);
      if (newer) throw new Error('[SW] 더 새 버전이 이미 있어 설치하지 않음: v' + SW_VERSION);
    }).then(() => caches.open(STATIC_CACHE)).then(cache => {
      console.log('[SW] 정적 파일 캐싱');
      // 브라우저 HTTP 캐시를 거치지 않고 서버의 최신 파일을 받아온다 (구버전 index.html 캐싱 방지)
      return Promise.allSettled(CACHE_FILES.map(f => cache.add(new Request(f, { cache: 'reload' }))));
    })
    // skipWaiting은 배너에서 사용자가 확인 후 메시지로 호출
  );
});

// ── skipWaiting 메시지 수신 ──
self.addEventListener('message', event => {
  if (event.data === 'skipWaiting') self.skipWaiting();
  // 화면에서 버전 확인용 (업데이트 배너가 옛 버전으로 되돌아가는 것을 막음)
  if (event.data === 'getVersion' && event.ports[0]) event.ports[0].postMessage(SW_VERSION);
});

// ── 활성화 ──
self.addEventListener('activate', event => {
  console.log('[SW] 활성화');
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys
          .filter(key => key !== CACHE_NAME && key !== STATIC_CACHE)
          .map(key => {
            console.log('[SW] 구버전 캐시 삭제:', key);
            return caches.delete(key);
          })
      );
    }).then(() => self.clients.claim())
  );
});

// ── 요청 인터셉트 (Cache First → Network Fallback) ──
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // http(s) 이외 요청은 무시
  if (!url.protocol.startsWith('http')) return;

  // GET 이외(저장·전송 등)와 다른 사이트 요청(Firebase 실시간 연결 등)은 서비스워커를 거치지 않는다.
  // Firebase 연결은 응답을 오래 붙잡고 있는 요청이라, 서비스워커가 이를 중계하면 '지금 업데이트'를 눌러도
  // 옛 서비스워커가 일을 끝내지 못해 새 버전으로 바로 바뀌지 않고 → 배너가 한 번 더 뜨던 원인이었다.
  // (구글 폰트와 Firebase 라이브러리 파일만 예외 — 오프라인에서도 열리도록 저장)
  if (request.method !== 'GET') return;
  const isFont = url.hostname.includes('fonts.googleapis.com') || url.hostname.includes('fonts.gstatic.com');
  const isSdk  = url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/');
  if (url.origin !== self.location.origin && !isFont && !isSdk) return;

  // WI(작업표준서) 앱은 자체 서비스워커로 관리 — 이 앱 캐시에 넣지 않는다
  if (url.origin === self.location.origin && url.pathname.toLowerCase().includes('/wi/')) return;

  // 화면(index.html): 네트워크 우선 — 항상 서버의 최신 화면을 연다. 오프라인·응답 지연(4초) 때만 저장본 사용.
  // (예전에는 캐시 우선이라, 새 서비스워커가 설치될 때 GitHub Pages가 아직 옛 index.html을 주면
  //  그 옛 화면이 저장돼서 '지금 업데이트'를 눌러도 화면이 바뀌지 않는 문제가 있었다)
  if (request.mode === 'navigate' && url.origin === self.location.origin) {
    const fromCache = () => caches.match('./index.html').then(r => r || caches.match(request))
      .then(r => r || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } }));
    const network = fetch(request, { cache: 'no-store' }).then(res => {
      // 서버가 404·오류를 주면(GitHub 반영 중 등) 저장해 둔 화면으로 연다
      if (!res || !res.ok) return fromCache();
      const copy = res.clone();
      caches.open(STATIC_CACHE).then(c => c.put('./index.html', copy));
      return res;
    });
    event.respondWith(Promise.race([
      network.catch(() => fromCache()),
      new Promise(resolve => setTimeout(resolve, 4000)).then(() => fromCache()),
    ]));
    return;
  }

  // 구글 폰트: 네트워크 우선
  if (url.hostname.includes('fonts.googleapis.com') || url.hostname.includes('fonts.gstatic.com')) {
    event.respondWith(
      fetch(request)
        .catch(() => caches.match(request)
          .then(r => r || new Response('', { status: 408 }))
        )
    );
    return;
  }

  // 나머지: 캐시 우선
  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) return cached;
      return fetch(request).then(response => {
        if (!response || response.status !== 200 || response.type === 'opaque') {
          return response || new Response('', { status: 404 });
        }
        const responseClone = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, responseClone));
        return response;
      }).catch(() => {
        if (request.destination === 'document') {
          return caches.match('./index.html')
            .then(r => r || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } }));
        }
        return new Response('', { status: 408 });
      });
    })
  );
});

// ── 푸시 알림 (향후 확장용) ──
self.addEventListener('push', event => {
  const data = event.data?.json() || {};
  const title = data.title || '조립생산현황 모니터링 시스템';
  const options = {
    body: data.body || '새 알림이 있습니다',
    icon: './icons/icon-192x192.png',
    badge: './icons/icon-72x72.png',
    vibrate: [100, 50, 100],
    data: { url: data.url || './' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(clients.openWindow(event.notification.data.url));
});

console.log('[SW] 조립생산현황 모니터링 시스템 Service Worker 로드됨');
