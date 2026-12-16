// اختبارات النسخة الاحتياطية — الملف الداخل بيتعامل معاه كبيانات غير موثوقة.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBackup, parseBackup, mergeBackup, favsToText, LIMITS } from '../src/lib/backup.js';

const sample = {
  favs: ['وحشتيني أوي ❤️', 'ربنا يخليكي ليا'],
  occ: [{ label: 'عيد جوازنا', date: '10-02' }],
  prefs: { relation: 'partner_wife', dialect: 'gulf', name: 'سارة' },
};

test('تصدير ثم استيراد بيرجّع نفس البيانات (round trip)', () => {
  const text = JSON.stringify(buildBackup(sample, new Date('2026-12-16T00:00:00Z')));
  const r = parseBackup(text);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.favs, sample.favs);
  assert.deepEqual(r.data.occ, sample.occ);
  assert.deepEqual(r.data.prefs, sample.prefs);
  assert.equal(r.dropped, 0);
});

test('الملف بيتسجّل عليه تاريخ التصدير وعلامة التطبيق والنسخة', () => {
  const b = buildBackup(sample, new Date('2026-12-16T00:00:00Z'));
  assert.equal(b.app, 'wisal-studio');
  assert.equal(b.version, 1);
  assert.equal(b.exportedAt, '2026-12-16T00:00:00.000Z');
});

test('بيرفض اللي مش JSON، وملف تطبيق تاني، ونسخة مش مدعومة، والكبير', () => {
  assert.equal(parseBackup('مش json').error, 'not_json');
  assert.equal(parseBackup('[]').error, 'bad_shape');
  assert.equal(parseBackup('null').error, 'bad_shape');
  assert.equal(parseBackup(JSON.stringify({ app: 'other', version: 1, data: {} })).error, 'wrong_app');
  assert.equal(parseBackup(JSON.stringify({ app: 'wisal-studio', version: 9, data: {} })).error, 'unsupported_version');
  assert.equal(parseBackup('x'.repeat(LIMITS.bytes + 1)).error, 'too_large');
  assert.equal(parseBackup(JSON.stringify({ app: 'wisal-studio', version: 1 })).error, 'bad_shape');
  assert.equal(parseBackup(42).error, 'not_text');
});

test('عناصر مش صالحة بتتشال وبتتعدّ: مناسبة بتاريخ غلط، مفضّلة مش نص، وتكرار', () => {
  const text = JSON.stringify({
    app: 'wisal-studio', version: 1,
    data: {
      favs: ['تمام', 123, null, { x: 1 }, 'تمام', ''],
      occ: [{ label: 'صح', date: '01-05' }, { label: 'غلط', date: '99-99' }, { label: '', date: '01-05' }, 'نص', { label: 'صح', date: '01-05' }],
    },
  });
  const r = parseBackup(text);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.favs, ['تمام']);
  assert.deepEqual(r.data.occ, [{ label: 'صح', date: '01-05' }]);
  assert.ok(r.dropped >= 6, `dropped=${r.dropped}`);
});

test('الحدود: مفيش أكتر من 30 مفضّلة و50 مناسبة، والنص الطويل بيتقص', () => {
  const favs = Array.from({ length: 100 }, (_, i) => `رسالة رقم ${i}`);
  const occ = Array.from({ length: 100 }, (_, i) => ({ label: `مناسبة ${i}`, date: '03-04' }));
  const r = parseBackup(JSON.stringify({ app: 'wisal-studio', version: 1, data: { favs, occ } }));
  assert.equal(r.data.favs.length, LIMITS.favs);
  assert.equal(r.data.occ.length, LIMITS.occ);
  const long = parseBackup(JSON.stringify({ app: 'wisal-studio', version: 1, data: { favs: ['أ'.repeat(5000)] } }));
  assert.equal(long.data.favs[0].length, LIMITS.text);
});

test('رموز التحكم بتتشال، والمفاتيح الخطرة بتتتجاهل (مفيش تلويث prototype)', () => {
  const hostile = '{"app":"wisal-studio","version":1,"__proto__":{"polluted":true},"data":{"favs":["a\\u0000b\\nc"],"occ":[],"prefs":{"__proto__":{"x":1},"constructor":{"y":1},"relation":"mother"}}}';
  const r = parseBackup(hostile);
  assert.equal(r.ok, true);
  assert.equal(r.data.favs[0], 'a b c');
  assert.equal({}.polluted, undefined);
  assert.equal({}.x, undefined);
  assert.deepEqual(r.data.prefs, { relation: 'mother' });
});

test('prefs غريبة بتتتجاهل: علاقة ولهجة مش معروفة مش بتدخل', () => {
  const r = parseBackup(JSON.stringify({ app: 'wisal-studio', version: 1, data: { prefs: { relation: 'hacker', dialect: 'klingon', name: '   ' } } }));
  assert.deepEqual(r.data.prefs, {});
});

test('الدمج بيحافظ على الموجود وبيضيف الجديد من غير تكرار', () => {
  const merged = mergeBackup(
    { favs: ['أ', 'ب'], occ: [{ label: 'س', date: '01-01' }] },
    { favs: ['ب', 'ج'], occ: [{ label: 'س', date: '01-01' }, { label: 'ص', date: '02-02' }] },
  );
  assert.deepEqual(merged.favs, ['أ', 'ب', 'ج']);
  assert.equal(merged.occ.length, 2);
});

test('الدمج بيحترم الحدود', () => {
  const cur = { favs: Array.from({ length: 30 }, (_, i) => `ق${i}`), occ: [] };
  const merged = mergeBackup(cur, { favs: ['جديد'], occ: [] });
  assert.equal(merged.favs.length, LIMITS.favs);
  assert.ok(!merged.favs.includes('جديد'));
});

test('تنزيل المفضّلة كنص مرقّم، وفاضي لو مفيش', () => {
  assert.equal(favsToText(['أ', 'ب']), '1. أ\n\n2. ب\n');
  assert.equal(favsToText([]), '');
});
