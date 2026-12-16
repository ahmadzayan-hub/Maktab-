// معالج طلبات /api/ai. الـ handler بياخد الـ providers والـ fetch كـ dependency
// عشان الاختبارات تشتغل من غير شبكة وعشان مفيش مفتاح يتقري غير من البيئة.
// مفيش console.log لمحتوى الطلب — بس أكواد الأخطاء (ومفيش أسرار في الرد).
import { buildComposeInput } from './prompts.js';
import { providersFromEnv } from './providers.js';
import { runFast, runConsensus } from './router.js';

const MAX_BODY = 4096;
const RATE = { windowMs: 60_000, max: 20 };

export function createHandler({ env = {}, fetchImpl, providers, now = () => Date.now() } = {}) {
  const hits = new Map(); // best-effort داخل الـ instance بس — مش حد صارم على مستوى البنية.

  return async function handler(req, res) {
    res.setHeader?.('cache-control', 'no-store');

    // حالة المزوّدين: الواجهة بتسأل قبل ما المستخدم يضغط، فمتقولش "اكتبلي بالذكاء"
    // وهو أصلاً مفيش مفتاح. بنرجّع الاسم والموديل بس — مفيش مفاتيح ولا نداء لأي موديل.
    if (req.method === 'GET') {
      const list = providers || providersFromEnv(env, fetchImpl);
      return send(res, 200, {
        configured: list.length,
        providers: list.map((p) => ({ id: p.id, label: p.label, model: p.model || null })),
        modes: list.length >= 2 ? ['fast', 'consensus'] : list.length === 1 ? ['fast'] : [],
      });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });

    if (!rateOk(req, hits, now())) return send(res, 429, { error: 'rate_limited' });

    const body = parseBody(req.body);
    if (!body) return send(res, 400, { error: 'bad_body' });
    const { mode, brief } = body;
    if (!['fast', 'consensus'].includes(mode)) return send(res, 400, { error: 'bad_mode' });
    if (!brief || typeof brief !== 'object') return send(res, 400, { error: 'bad_brief' });

    const list = providers || providersFromEnv(env, fetchImpl);
    if (list.length === 0) return send(res, 503, { error: 'no_provider_configured' });

    const input = buildComposeInput(brief);
    const timeoutMs = Number(env.AI_TIMEOUT_MS) || 15000;
    try {
      const out = mode === 'consensus'
        ? await runConsensus({ task: 'compose', providers: list, input, timeoutMs, arabic: input.arabic })
        : await runFast({ task: 'compose', providers: list, input, timeoutMs, arabic: input.arabic });
      return send(res, 200, out);
    } catch (e) {
      // بنرجّع محاولات (provider + كود) بس — مفيش نص ولا تفاصيل داخلية.
      return send(res, 502, { error: 'all_providers_failed', attempts: e.attempts || [] });
    }
  };
}

function parseBody(raw) {
  if (raw == null) return null;
  if (typeof raw === 'string') {
    if (raw.length > MAX_BODY) return null;
    try { return JSON.parse(raw); } catch { return null; }
  }
  if (typeof raw === 'object') {
    try { return JSON.stringify(raw).length <= MAX_BODY ? raw : null; } catch { return null; }
  }
  return null;
}

function rateOk(req, hits, t) {
  const ip = String(req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || 'anon').split(',')[0].trim();
  const arr = (hits.get(ip) || []).filter((x) => t - x < RATE.windowMs);
  if (arr.length >= RATE.max) { hits.set(ip, arr); return false; }
  arr.push(t);
  hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return true;
}

function send(res, status, payload) {
  res.status(status).json(payload);
}
