// اختبارات الراوتر: fallback، المجلس، الحكم، والحواجز — بمزوّدين وهميين، من غير شبكة.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  runFast, runConsensus, passesGuards, scoreCandidate, parseVerdict, orderFor, judge,
} from '../ai/router.js';

const ok = (id, text, label = id) => ({ id, label, complete: async () => text });
const fail = (id, code = 'HTTP_500') => ({
  id, label: id,
  complete: async () => { throw Object.assign(new Error(code), { code }); },
});
const slow = (id, ms, text = 'بطيء') => ({
  id, label: id,
  complete: () => new Promise((r) => setTimeout(() => r(text), ms)),
});
const input = { system: 's', user: 'u', arabic: true };
const GOOD_A = 'وحشتيني أوي، ربنا يخليكي ليا ❤️';
const GOOD_B = 'اشتقتلك جداً، وقلبي معاك دايماً.';

test('fast: بيستخدم أول مزوّد حسب ترتيب المهمة', async () => {
  const r = await runFast({ task: 'compose', providers: [ok('github', GOOD_B), ok('anthropic', GOOD_A)], input });
  assert.equal(r.provider, 'anthropic');
  assert.equal(r.attempts.length, 1);
});

test('fast: لو المزوّد الأول وقع بيكمل على التاني (fallback)', async () => {
  const r = await runFast({ task: 'compose', providers: [fail('anthropic'), ok('openai', GOOD_B)], input });
  assert.equal(r.provider, 'openai');
  assert.deepEqual(r.attempts.map((a) => [a.provider, a.ok]), [['anthropic', false], ['openai', true]]);
});

test('fast: لو المزوّد اتأخّر عن المهلة بيتخطى', async () => {
  const r = await runFast({ task: 'compose', providers: [slow('anthropic', 200), ok('openai', GOOD_B)], input, timeoutMs: 50 });
  assert.equal(r.provider, 'openai');
  assert.equal(r.attempts[0].error, 'TIMEOUT');
});

test('fast: لو كل المزوّدين وقعوا بيرمي ALL_PROVIDERS_FAILED مع المحاولات', async () => {
  await assert.rejects(
    () => runFast({ task: 'compose', providers: [fail('anthropic'), fail('openai', 'HTTP_429')], input }),
    (e) => e.code === 'ALL_PROVIDERS_FAILED' && e.attempts.length === 2 && e.attempts[1].error === 'HTTP_429',
  );
});

test('الحواجز: مزوّد بيدّعي تشفير E2EE بيترفض ويتخطى', async () => {
  const bad = 'رسالتك مشفّرة من طرف لطرف 🔒';
  const r = await runFast({ task: 'compose', providers: [ok('anthropic', bad), ok('openai', GOOD_B)], input });
  assert.equal(r.provider, 'openai');
  assert.equal(r.attempts[0].error, 'GUARD_REJECTED');
});

test('الحواجز: ادعاء إن الرسالة اتبعتت تلقائياً بيتمنع', () => {
  assert.equal(passesGuards('تم الإرسال تلقائي للطرف'), false);
  assert.equal(passesGuards('ربنا يخليكي ليا'), true);
  assert.equal(passesGuards(''), false);
  assert.equal(passesGuards('أ'.repeat(700)), false);
  assert.equal(passesGuards('قالب {{name}} ناقص'), false);
});

test('المجلس: مزوّد واحد بس بيرجع مباشرة من غير حكم', async () => {
  const r = await runConsensus({ task: 'compose', providers: [ok('anthropic', GOOD_A)], input });
  assert.equal(r.judge.method, 'single');
  assert.equal(r.text, GOOD_A);
});

test('المجلس: الحكم (Claude) بيختار الاقتراح اللي يقوله', async () => {
  const judgeP = ok('anthropic', '{"choice": 1, "reason": "أدفأ وأقصر"}');
  const r = await runConsensus({
    task: 'compose',
    providers: [ok('openai', GOOD_A), judgeP, ok('github', 'نص تاني')],
    input,
  });
  // الحكم بيتكلم عبر أول مزوّد في ترتيب الحكم (anthropic) — بيختار الرقم 1 من الاقتراحات المتاحة.
  assert.equal(r.judge.method, 'llm');
  assert.equal(r.judge.by, 'anthropic');
  assert.equal(r.candidates.length, 3);
  assert.equal(r.text, r.candidates[1].text);
  assert.equal(r.judge.reason, 'أدفأ وأقصر');
});

test('المجلس: لو الحكم رد بحاجة مش JSON بيقع على التقييم الآلي', async () => {
  const r = await runConsensus({
    task: 'compose',
    providers: [ok('anthropic', 'مش JSON خالص'), ok('openai', GOOD_A), ok('github', GOOD_B)],
    input,
  });
  assert.equal(r.judge.method, 'heuristic');
  assert.ok(r.candidates.some((c) => c.text === r.text));
});

test('المجلس: مزوّد وقع في الوسط ما بيوقفش المجلس', async () => {
  const r = await runConsensus({
    task: 'compose',
    providers: [fail('anthropic'), ok('openai', GOOD_A), ok('github', GOOD_B)],
    input,
  });
  assert.equal(r.candidates.length, 2);
  assert.ok(['openai', 'github'].includes(r.provider));
});

test('المجلس: كل المزوّدين وقعوا بيرمي', async () => {
  await assert.rejects(
    () => runConsensus({ task: 'compose', providers: [fail('anthropic'), fail('openai')], input }),
    (e) => e.code === 'ALL_PROVIDERS_FAILED',
  );
});

test('الحكم: JSON بره النطاق بيترفض', () => {
  assert.equal(parseVerdict('{"choice": 5}', 2), null);
  assert.equal(parseVerdict('{"choice": -1}', 2), null);
  assert.equal(parseVerdict('{"choice": "0"}', 2), null); // لازم رقم صحيح
  assert.deepEqual(parseVerdict('ده الرد: {"choice": 0, "reason": "x"}', 2), { index: 0, reason: 'x' });
});

test('الترتيب: المزوّدين بيتفرزوا حسب تفضيل المهمة', () => {
  const list = [ok('github', 'x'), ok('openai', 'x'), ok('anthropic', 'x')];
  assert.deepEqual(orderFor('compose', list).map((p) => p.id), ['anthropic', 'openai', 'github']);
  assert.deepEqual(orderFor('refine', list).map((p) => p.id), ['openai', 'anthropic', 'github']);
});

test('التقييم الآلي بيفضّل النص البسيط المعقول على القايمة الطويلة', () => {
  const simple = 'وحشتيني أوي وقلبي معاكي دايماً.';
  const list = '- أول حاجة\n- تانية حاجة\n- تالتة حاجة وطويلة جداً '.repeat(6);
  assert.ok(scoreCandidate(simple) > scoreCandidate(list));
});

test('judge: لو كل الحكّام وقعوا بيرجع للتقييم الآلي', async () => {
  const cands = [{ provider: 'a', text: GOOD_A }, { provider: 'b', text: GOOD_B }];
  const v = await judge({ candidates: cands, judgeProviders: [fail('anthropic')], input, timeoutMs: 100, arabic: true });
  assert.equal(v.method, 'heuristic');
});
