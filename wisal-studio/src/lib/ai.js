// عميل المتصفح لـ /api/ai. بيبعت الـ brief بس (مش system prompt). لو الذكاء مش
// متاح (مفيش مفاتيح، أوفلاين، أو السيرفر واقع) بيرجّع ok:false والواجهة بتفضل على
// الاقتراحات المحلية من غير ما تتكسر.
export async function askAI({ mode = 'fast', brief }, { signal } = {}) {
  try {
    const res = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode, brief }),
      signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, error: data.error || 'http_error', attempts: data.attempts || [] };
    return { ok: true, ...data };
  } catch (e) {
    if (e?.name === 'AbortError') return { ok: false, status: 0, error: 'aborted' };
    return { ok: false, status: 0, error: 'network' };
  }
}

// حالة المزوّدين (أسماء وموديلات بس — مفيش مفاتيح ومفيش نداء لأي موديل). لو السيرفر
// مش متاح (تطوير محلي من غير vercel dev) بيرجّع null والواجهة بتتصرّف كأن الذكاء مش متظبّط.
export async function getAIStatus({ signal } = {}) {
  try {
    const res = await fetch('/api/ai', { method: 'GET', signal });
    if (!res.ok) return null;
    const j = await res.json();
    if (!j || !Array.isArray(j.providers)) return null;
    return j;
  } catch {
    return null;
  }
}

export const AI_ERRORS = {
  no_provider_configured: 'الذكاء مش متظبّط على السيرفر لسه. الاقتراحات المحلية فوق شغّالة.',
  all_providers_failed: 'المزوّدين مش شغّالين دلوقتي. جرّب بعد شوية، أو استخدم الاقتراحات المحلية.',
  rate_limited: 'طلبات كتير في وقت قصير. استنى دقيقة وجرّب تاني.',
  network: 'مفيش اتصال بالسيرفر. الاقتراحات المحلية شغّالة من غير نت.',
  aborted: 'اتلغى الطلب.',
};
