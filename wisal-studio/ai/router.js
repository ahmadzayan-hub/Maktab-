// منطق الراوتر: بيختار المزوّد حسب المهمة، بيعمل fallback لو مزوّد وقع أو اتأخّر،
// وفي وضع "المجلس" بيسأل كل المتاحين، وحكم (Orchestrator) بيختار أحسن اقتراح.
// الدوال هنا نقية (مفيش fetch ولا env) — الشبكة بتتحقن من برّه — فبتتختبر محلياً.

// ترتيب التفضيل لكل مهمة. Claude أول في الكتابة العربية الدافية، وChatGPT
// بيبقى احتياط قوي، وCopilot (نماذج GitHub) آخر خط. الترتيب ده بيتطبّق على
// اللي متاح بس.
export const ROUTES = {
  compose: ['anthropic', 'openai', 'github'],
  refine: ['openai', 'anthropic', 'github'],
  judge: ['anthropic', 'openai', 'github'],
};

export const FORBIDDEN_PATTERNS = [
  // ادعاء تشفير من طرف لطرف — مفيش E2EE لسه (شوف ADR-002 في الريبو).
  /تشفير\s+من\s+طرف\s+لطرف|مشفّر[ةه]?\s+من\s+طرف\s+لطرف|مشفر[ةه]?\s+من\s+طرف\s+لطرف/,
  /end[-\s]?to[-\s]?end\s+encrypt/i,
  // ادعاء إرسال حصل فعلاً — الإرسال دايماً بإيد المستخدم.
  /تم\s+(الإرسال|الارسال|إرسال)\s+(تلقائي|للطرف)/,
  // قوالب مكسورة أو مرجّعة من الموديل.
  /\{\{|\}\}/,
];

export function passesGuards(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 600) return false;
  return !FORBIDDEN_PATTERNS.some((re) => re.test(t));
}

// تقييم heuristic — بيشتغل لو الحكم فشل. بيفضّل: نص بسيط (من غير ماركداون)،
// طول معقول، ونسبة عربي عالية لو الطلب عربي.
export function scoreCandidate(text, { arabic = true } = {}) {
  const t = String(text || '').trim();
  let s = 0;
  if (t.length >= 25 && t.length <= 320) s += 3;
  else if (t.length <= 450) s += 1;
  if (!/^\s*([#*\-•]|\d+[.)])/m.test(t) && !/\*\*|^#+\s/m.test(t)) s += 2; // نص بسيط مش قايمة
  if (arabic) {
    const letters = t.replace(/[^\p{L}]/gu, '');
    const ar = (letters.match(/[\u0600-\u06FF]/g) || []).length;
    if (letters.length && ar / letters.length >= 0.6) s += 3;
  }
  if (!/[""«»]/.test(t)) s += 1;
  return s;
}

// بيجرّب المزوّدين بالترتيب. أول واحد ينجح بيرجع. كل محاولة بتتسجّل (بدون محتوى).
export async function runFast({ task, providers, input, timeoutMs = 15000, arabic = true }) {
  const order = orderFor(task, providers);
  const attempts = [];
  for (const p of order) {
    const started = Date.now();
    try {
      const text = await withTimeout(p.complete(input), timeoutMs);
      if (!passesGuards(text)) throw Object.assign(new Error('guard'), { code: 'GUARD_REJECTED' });
      attempts.push({ provider: p.id, ok: true, ms: Date.now() - started });
      return { text, provider: p.id, label: p.label, mode: 'fast', attempts };
    } catch (e) {
      attempts.push({ provider: p.id, ok: false, ms: Date.now() - started, error: errCode(e) });
    }
  }
  throw Object.assign(new Error('ALL_PROVIDERS_FAILED'), { code: 'ALL_PROVIDERS_FAILED', attempts });
}

// وضع المجلس: كل المتاحين بيجاوبوا بالتوازي، والحكم بيختار. لو الحكم فشل،
// بيتختار بالـ heuristic. الاقتراحات كلها بترجع عشان المستخدم يشوفها.
export async function runConsensus({ task, providers, input, timeoutMs = 20000, arabic = true }) {
  const ordered = orderFor(task, providers);
  const started = ordered.map((p) => ({ p, started: Date.now() }));
  const settled = await Promise.allSettled(
    started.map(({ p }) => withTimeout(p.complete(input), timeoutMs)),
  );

  const attempts = [];
  const candidates = [];
  settled.forEach((r, i) => {
    const p = started[i].p;
    const ms = Date.now() - started[i].started;
    if (r.status === 'fulfilled' && passesGuards(r.value)) {
      candidates.push({ provider: p.id, label: p.label, text: r.value.trim() });
      attempts.push({ provider: p.id, ok: true, ms });
    } else {
      const err = r.status === 'rejected' ? r.reason : Object.assign(new Error('guard'), { code: 'GUARD_REJECTED' });
      attempts.push({ provider: p.id, ok: false, ms, error: errCode(err) });
    }
  });

  if (candidates.length === 0) {
    throw Object.assign(new Error('ALL_PROVIDERS_FAILED'), { code: 'ALL_PROVIDERS_FAILED', attempts });
  }
  if (candidates.length === 1) {
    return { text: candidates[0].text, provider: candidates[0].provider, label: candidates[0].label,
      mode: 'consensus', judge: { method: 'single', reason: 'مزوّد واحد رجّع نتيجة صالحة' }, candidates, attempts };
  }

  const verdict = await judge({ candidates, judgeProviders: ordered, input, timeoutMs, arabic });
  const winner = candidates[verdict.index];
  return { text: winner.text, provider: winner.provider, label: winner.label, mode: 'consensus',
    judge: { method: verdict.method, by: verdict.by, reason: verdict.reason }, candidates, attempts };
}

// الحكم: أول مزوّد متاح بيقيّم الاقتراحات ويرجّع JSON. لو مفيش JSON صالح أو كل
// الحكّام وقعوا، بنرجع للتقييم الآلي.
export async function judge({ candidates, judgeProviders, input, timeoutMs, arabic }) {
  const prompt = judgePrompt(candidates, input);
  for (const p of judgeProviders) {
    try {
      const raw = await withTimeout(p.complete({ system: prompt.system, user: prompt.user, maxTokens: 200 }), timeoutMs);
      const parsed = parseVerdict(raw, candidates.length);
      if (parsed) return { index: parsed.index, method: 'llm', by: p.id, reason: parsed.reason };
    } catch (_) { /* نجرّب الحكم اللي بعده */ }
  }
  const scores = candidates.map((c, i) => ({ i, s: scoreCandidate(c.text, { arabic }) }));
  scores.sort((a, b) => b.s - a.s || a.i - b.i);
  return { index: scores[0].i, method: 'heuristic', by: null, reason: 'تقييم آلي: طول مناسب ونص بسيط' };
}

export function judgePrompt(candidates, input) {
  const list = candidates.map((c, i) => `[${i}] ${c.text}`).join('\n');
  return {
    system:
      'أنت محكّم لاقتراحات رسائل عائلية بالعربي. اختار الاقتراح الأدفأ والأطبع في اللهجة المطلوبة، ' +
      'الأقصر في المعنى، من غير أي ادعاءات تقنية أو وعود. ردّك JSON فقط بالشكل: {"choice": <رقم>, "reason": "<جملة قصيرة>"}',
    user: `سياق الرسالة (للمحكّم فقط):\n${input.user}\n\nالاقتراحات:\n${list}`,
  };
}

export function parseVerdict(raw, n) {
  const m = String(raw || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    if (typeof j.choice !== 'number' || !Number.isInteger(j.choice)) return null;
    const index = j.choice;
    if (index < 0 || index >= n) return null;
    return { index, reason: String(j.reason || '').slice(0, 200) };
  } catch {
    return null;
  }
}

export function orderFor(task, providers) {
  const pref = ROUTES[task] || ROUTES.compose;
  return [...providers].sort((a, b) => {
    const ia = pref.indexOf(a.id), ib = pref.indexOf(b.id);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}

function withTimeout(promise, ms) {
  let t;
  const timeout = new Promise((_, rej) => {
    t = setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

function errCode(e) {
  return e?.code || (e?.name === 'AbortError' ? 'TIMEOUT' : 'ERROR');
}
