// محوّلات مزوّدي الذكاء — كل مزوّد بيتكلّم بواجهته الرسمية، والمفاتيح بتيجي من
// متغيّرات البيئة على السيرفر بس (مش من المتصفح أبداً). الـ fetch بيتحقن من بره
// عشان الاختبارات تشتغل من غير شبكة.

export const PROVIDER_IDS = ['anthropic', 'openai', 'github'];

const LABELS = { anthropic: 'Claude', openai: 'ChatGPT', github: 'Copilot (GitHub Models)' };

// رسالة الخطأ بتحمل كود الحالة بس، من غير نص الرد (ممكن يرجّع أجزاء من الطلب).
function providerError(provider, status) {
  const err = new Error(`${provider} HTTP ${status}`);
  err.code = `HTTP_${status}`;
  err.provider = provider;
  return err;
}

async function postJson(fetchImpl, url, headers, body, signal) {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw providerError(url, res.status);
  return res.json();
}

// Claude — Anthropic Messages API.
export function anthropicAdapter({ apiKey, model = 'claude-sonnet-5', fetchImpl = fetch }) {
  return {
    id: 'anthropic',
    label: LABELS.anthropic,
    model,
    async complete({ system, user, maxTokens = 500, signal }) {
      const j = await postJson(
        fetchImpl,
        'https://api.anthropic.com/v1/messages',
        { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
        { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] },
        signal,
      );
      return (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    },
  };
}

// ChatGPT — OpenAI Chat Completions.
export function openaiAdapter({ apiKey, model = 'gpt-4.1', fetchImpl = fetch }) {
  return {
    id: 'openai',
    label: LABELS.openai,
    model,
    async complete({ system, user, maxTokens = 500, signal }) {
      const j = await postJson(
        fetchImpl,
        'https://api.openai.com/v1/chat/completions',
        { authorization: `Bearer ${apiKey}` },
        {
          model,
          max_tokens: maxTokens,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        },
        signal,
      );
      return String(j.choices?.[0]?.message?.content ?? '').trim();
    },
  };
}

// Copilot — نماذج GitHub (OpenAI-compatible) بتوكن GitHub بتاع الحساب.
export function githubAdapter({ token, model = 'openai/gpt-4.1', fetchImpl = fetch }) {
  return {
    id: 'github',
    label: LABELS.github,
    model,
    async complete({ system, user, maxTokens = 500, signal }) {
      const j = await postJson(
        fetchImpl,
        'https://models.github.ai/inference/chat/completions',
        { authorization: `Bearer ${token}` },
        {
          model,
          max_tokens: maxTokens,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        },
        signal,
      );
      return String(j.choices?.[0]?.message?.content ?? '').trim();
    },
  };
}

// بيبني المزوّدين المتاحين من البيئة بس. مزوّد من غير مفتاح ببساطة مش موجود في القائمة.
export function providersFromEnv(env, fetchImpl = fetch) {
  const out = [];
  if (env.ANTHROPIC_API_KEY) out.push(anthropicAdapter({ apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL || undefined, fetchImpl }));
  if (env.OPENAI_API_KEY) out.push(openaiAdapter({ apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || undefined, fetchImpl }));
  if (env.GITHUB_MODELS_TOKEN) out.push(githubAdapter({ token: env.GITHUB_MODELS_TOKEN, model: env.GITHUB_MODEL || undefined, fetchImpl }));
  return out;
}
