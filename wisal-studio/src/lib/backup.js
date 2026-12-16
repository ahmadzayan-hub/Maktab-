// نسخة احتياطية محلية: تصدير/استيراد المفضّلة والمناسبات كملف JSON. بتشتغل من
// المتصفح على الموبايل والكمبيوتر، ومفيش حاجة بتتبعت لأي سيرفر. الملف الداخل
// بيتعامل معاه كبيانات غير موثوقة: بنبني كائنات جديدة بحقول محددة بس (مفيش
// نسخ مباشر من الملف)، وبنحدّ الأحجام، وبنرفض أي شكل مش متوقّع.
import { daysUntil, RELATIONS, DIALECTS } from './compose.js';

export const BACKUP = { app: 'wisal-studio', version: 1 };
export const LIMITS = { bytes: 200_000, favs: 30, occ: 50, text: 600, label: 60, name: 40 };

const REL_IDS = new Set(RELATIONS.map((r) => r.id));
const DIALECT_IDS = new Set(DIALECTS.map((d) => d.id));

// بيشيل رموز التحكم ويقص الطول. مش بنعمل escape للـ HTML هنا لأن React بيعمله وقت العرض.
function clean(v, max) {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function buildBackup({ favs = [], occ = [], prefs = {} }, now = new Date()) {
  return {
    ...BACKUP,
    exportedAt: now.toISOString(),
    data: {
      favs: favs.slice(0, LIMITS.favs).map((t) => clean(t, LIMITS.text)).filter(Boolean),
      occ: occ.slice(0, LIMITS.occ).map((o) => ({ label: clean(o.label, LIMITS.label), date: clean(o.date, 5) })),
      prefs: {
        relation: REL_IDS.has(prefs.relation) ? prefs.relation : undefined,
        dialect: DIALECT_IDS.has(prefs.dialect) ? prefs.dialect : undefined,
        name: clean(prefs.name, LIMITS.name) || undefined,
      },
    },
  };
}

// بيرجّع { ok:true, data, dropped } أو { ok:false, error }. dropped = عدد العناصر
// اللي اتشالت لأنها مش صالحة، عشان الواجهة تقول للمستخدم بصراحة.
export function parseBackup(text) {
  if (typeof text !== 'string') return { ok: false, error: 'not_text' };
  if (text.length > LIMITS.bytes) return { ok: false, error: 'too_large' };
  let raw;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: 'not_json' }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'bad_shape' };
  if (raw.app !== BACKUP.app) return { ok: false, error: 'wrong_app' };
  if (raw.version !== BACKUP.version) return { ok: false, error: 'unsupported_version' };
  const d = raw.data;
  if (!d || typeof d !== 'object') return { ok: false, error: 'bad_shape' };

  let dropped = 0;
  const favsIn = Array.isArray(d.favs) ? d.favs : [];
  const occIn = Array.isArray(d.occ) ? d.occ : [];
  if (!Array.isArray(d.favs) && d.favs !== undefined) dropped += 1;
  if (!Array.isArray(d.occ) && d.occ !== undefined) dropped += 1;

  const favs = [];
  for (const t of favsIn.slice(0, LIMITS.favs * 2)) {
    const c = typeof t === 'string' ? clean(t, LIMITS.text) : '';
    if (c && !favs.includes(c)) favs.push(c); else dropped += 1;
    if (favs.length >= LIMITS.favs) break;
  }

  const occ = [];
  for (const o of occIn.slice(0, LIMITS.occ * 2)) {
    const label = o && typeof o === 'object' ? clean(o.label, LIMITS.label) : '';
    const date = o && typeof o === 'object' ? clean(o.date, 5) : '';
    const dup = occ.some((x) => x.label === label && x.date === date);
    if (label && daysUntil(date) != null && !dup) occ.push({ label, date }); else dropped += 1;
    if (occ.length >= LIMITS.occ) break;
  }

  const p = d.prefs && typeof d.prefs === 'object' ? d.prefs : {};
  const prefs = {};
  if (REL_IDS.has(p.relation)) prefs.relation = p.relation;
  if (DIALECT_IDS.has(p.dialect)) prefs.dialect = p.dialect;
  const nm = clean(p.name, LIMITS.name);
  if (nm) prefs.name = nm;

  return { ok: true, data: { favs, occ, prefs }, dropped };
}

// دمج: الموجود الأول وبعده الجديد من غير تكرار، مع احترام الحدود.
export function mergeBackup(current, incoming) {
  const favs = [...current.favs];
  for (const t of incoming.favs) if (!favs.includes(t)) favs.push(t);
  const occ = [...current.occ];
  for (const o of incoming.occ) {
    if (!occ.some((x) => x.label === o.label && x.date === o.date)) occ.push(o);
  }
  return { favs: favs.slice(0, LIMITS.favs), occ: occ.slice(0, LIMITS.occ) };
}

export function favsToText(favs) {
  return favs.map((t, i) => `${i + 1}. ${t}`).join('\n\n') + (favs.length ? '\n' : '');
}

export const BACKUP_ERRORS = {
  not_text: 'الملف مش نص.',
  too_large: 'الملف كبير أوي (الحد الأقصى 200 كيلوبايت).',
  not_json: 'الملف مش نسخة احتياطية صالحة (مش JSON).',
  bad_shape: 'شكل الملف مش مظبوط.',
  wrong_app: 'الملف ده مش نسخة من وصال Studio.',
  unsupported_version: 'نسخة الملف مش مدعومة.',
};
