// بناء الـ prompt على السيرفر من بيانات منظّمة بس. المتصفح بيبعت الـ brief (علاقة،
// نيّة، لهجة...) — مش system prompt — فمفيش حد يقدر يحقن تعليماته من برّه.
import { RELATIONS, INTENTS, DIALECTS } from '../src/lib/compose.js';

const DIALECT_NAME = Object.fromEntries(DIALECTS.map((d) => [d.id, d.label]));
const INTENT_NAME = Object.fromEntries(INTENTS.map((i) => [i.id, i.label]));
const REL = Object.fromEntries(RELATIONS.map((r) => [r.id, r]));

export function buildComposeInput(brief) {
  const rel = REL[brief.relationId] || RELATIONS[0];
  const intent = INTENT_NAME[brief.intentId] || 'كلمة من القلب';
  const dialect = DIALECT_NAME[brief.dialectId || brief.dialect] || 'مصري';
  const name = clip(brief.name, 40);
  const context = clip(brief.context, 400);
  const length = brief.length === 'short' ? 'سطر واحد قصير' : 'سطرين دافيين';

  const system =
    'أنت بتكتب رسالة عربية دافئة لشخص عزيز على المستخدم. ' +
    `اكتب باللهجة: ${dialect}. ` +
    (rel.fem ? 'المرسل إليه أنثى: استخدم صيغة المؤنث. ' : 'المرسل إليه ذكر: استخدم صيغة المذكر. ') +
    `الطول: ${length}. ` +
    'اكتب نص الرسالة بس: من غير شرح، من غير عناوين، من غير قوايم، ومن غير علامات تنسيق ماركداون. ' +
    'ممنوع تدّعي إن الرسالة مشفّرة، أو إنها اتبعتت، أو أي وعود بالنيابة عن المستخدم.';

  const user = [
    `العلاقة: ${rel.label}`,
    `النيّة: ${intent}`,
    name ? `اسم أو دلع المرسل إليه: ${name}` : null,
    context ? `سياق من المستخدم: ${context}` : null,
    brief.emoji === false ? 'من غير إيموجي.' : 'ممكن إيموجي واحد معبّر.',
    'اكتب الرسالة دلوقتي.',
  ].filter(Boolean).join('\n');

  return { system, user, arabic: true };
}

function clip(v, n) {
  return String(v || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
}

export const BRIEF_LIMITS = { name: 40, context: 400 };
