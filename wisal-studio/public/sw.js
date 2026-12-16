// Service Worker: بيخزّن الهيكل عشان الواجهة تفتح حتى أوفلاين.
// مفيش كاش لأي طلب /api/ — الذكاء لازم ييجي من السيرفر في كل مرة.
//
// ملاحظة مهمة: أسماء ملفات /assets/ فيها hash بيتغيّر مع كل بناء، فمش ينفع نكتبها
// ثابتة هنا. بنقراها من الـ HTML وقت التثبيت. من غير كده أول زيارة كانت بتكاشّي
// الـ HTML بس، والتطبيق بيفتح فاضي أوفلاين لأن الـ JS مكنش في الكاش.
const CACHE = 'wisal-studio-v3';
const SHELL = ['/', '/favicon.svg', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

async function precache() {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  try {
    const html = await (await fetch('/', { cache: 'reload' })).text();
    const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))];
    await cache.addAll(assets);
  } catch {
    // لو فشل (شبكة ضعيفة) الهيكل لسه متكاشّي، والأصول هتتكاشّى مع أول استخدام.
  }
}

self.addEventListener('install', (e) => {
  e.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // مفيش كاش للذكاء
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && (url.pathname.startsWith('/assets/') || SHELL.includes(url.pathname))) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(async () => {
        // ignoreVary: بعض السيرفرات بترد بـ "Vary: Origin"، وطلب الـ module script
        // بيجي بـ Origin مختلف عن اللي اتخزّن بيه — فالمطابقة العادية بتفوّت الملف
        // وهو موجود في الكاش. الملفات دي ثابتة فتجاهل Vary آمن.
        const hit = await caches.match(e.request, { ignoreVary: true });
        if (hit) return hit;
        // الصفحة الرئيسية بس هي اللي ترجع كـ fallback للتنقّل. أي طلب تاني (JS/CSS/صورة)
        // لازم يفشل بوضوح — رجوع HTML بدل JS هو اللي خلّى العطل مضلّل.
        if (e.request.mode === 'navigate') return caches.match('/', { ignoreVary: true });
        return Response.error();
      }),
  );
});
