import React, { useEffect, useMemo, useState } from 'react';
import { askAI, getAIStatus, AI_ERRORS } from './lib/ai.js';
import { buildBackup, parseBackup, mergeBackup, favsToText, BACKUP_ERRORS } from './lib/backup.js';
import {
  compose, whatsappLink, daysUntil,
  RELATIONS, INTENTS, DIALECTS, relationById,
} from './lib/compose.js';

// تخزين محلي آمن: في وضع التصفّح الخاص الوصول نفسه ممكن يرمي استثناء.
const store = {
  get(key, def) {
    try { const v = localStorage.getItem(key); return v == null ? def : JSON.parse(v); }
    catch { return def; }
  },
  set(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* مش حرج */ } },
};

function Chips({ options, value, onChange, idKey = 'id', label }) {
  return (
    <div className="field">
      <span className="lbl">{label}</span>
      <div className="chips" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o[idKey]}
            type="button"
            className={'chip' + (value === o[idKey] ? ' sel' : '')}
            aria-pressed={value === o[idKey]}
            onClick={() => onChange(o[idKey])}
          >
            {o.emoji ? o.emoji + ' ' : ''}{o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Suggestion({ item, number, onFav, isFav, onRegen }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(item.text); setCopied(true); setTimeout(() => setCopied(false), 1600); }
    catch { /* بعض المتصفحات بتمنع النسخ من غير تفاعل مباشر */ }
  };
  return (
    <article className="sug">
      <div className="sug-top">
        <span className="theme">{number}️⃣ {item.theme}</span>
        <button className="icon" onClick={onFav} aria-pressed={isFav} title="مفضّلة">{isFav ? '★' : '☆'}</button>
      </div>
      <p className="sug-text">{item.text}</p>
      <div className="sug-actions">
        {/* الإرسال دايماً بإيد المستخدم: الرابط بيفتح واتساب بالرسالة جاهزة، وهو بيدوس Send. */}
        <a className="btn" href={whatsappLink(item.text)} target="_blank" rel="noopener noreferrer">📲 افتح في واتساب</a>
        <button className="ghost" onClick={copy}>{copied ? '✅ اتنسخت' : '📋 نسخ'}</button>
        <button className="ghost" onClick={onRegen}>🔄 غيّرها</button>
      </div>
    </article>
  );
}

export default function App() {
  const [theme, setTheme] = useState(() => store.get('wisal.theme', 'light'));
  const [relationId, setRelationId] = useState(() => store.get('wisal.relation', 'partner_wife'));
  const [intentId, setIntentId] = useState('general');
  const [dialect, setDialect] = useState(() => store.get('wisal.dialect', 'egyptian'));
  const [name, setName] = useState(() => store.get('wisal.name', ''));
  const [context, setContext] = useState('');
  const [slot, setSlot] = useState('manual');
  const [length, setLength] = useState('warm');
  const [emoji, setEmoji] = useState(true);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 100000));
  const [items, setItems] = useState([]);
  const [favs, setFavs] = useState(() => store.get('wisal.favs', []));
  const [aiOn, setAiOn] = useState(() => store.get('wisal.ai', false));
  const [aiMode, setAiMode] = useState(() => store.get('wisal.aiMode', 'fast'));
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState(null);
  const [aiStatus, setAiStatus] = useState(undefined); // undefined=بيتحمّل، null=مش متاح
  const [backupMsg, setBackupMsg] = useState(null);
  const [occ, setOcc] = useState(() => store.get('wisal.occ', []));
  const [occLabel, setOccLabel] = useState('');
  const [occDate, setOccDate] = useState('');

  useEffect(() => { document.documentElement.setAttribute('data-theme', theme); store.set('wisal.theme', theme); }, [theme]);
  useEffect(() => { store.set('wisal.relation', relationId); }, [relationId]);
  useEffect(() => { store.set('wisal.dialect', dialect); }, [dialect]);
  useEffect(() => { store.set('wisal.name', name); }, [name]);
  useEffect(() => { store.set('wisal.favs', favs); }, [favs]);
  useEffect(() => { store.set('wisal.ai', aiOn); }, [aiOn]);
  useEffect(() => { store.set('wisal.aiMode', aiMode); }, [aiMode]);
  useEffect(() => {
    if (!aiOn) return undefined;
    const ac = new AbortController();
    setAiStatus(undefined);
    getAIStatus({ signal: ac.signal }).then((st) => {
      setAiStatus(st);
      // لو مفيش غير مزوّد واحد، المجلس مالوش معنى — نرجع للسريع.
      if (st && !st.modes.includes('consensus')) setAiMode('fast');
    });
    return () => ac.abort();
  }, [aiOn]);
  useEffect(() => { store.set('wisal.occ', occ); }, [occ]);

  const generate = (newSeed) => {
    const s = newSeed == null ? Math.floor(Math.random() * 100000) : newSeed;
    setSeed(s);
    setItems(compose({ relationId, intentId, dialect, name, context, slot, length, emoji, seed: s }, 2));
  };

  // أول تحميل: نولّد اقتراح فوراً عشان الصفحة ما تبانش فاضية.
  useEffect(() => { generate(); /* eslint-disable-next-line */ }, []);

  // Ctrl/⌘ + Enter = توليد، زي نسخة الديسكتوب.
  useEffect(() => {
    const h = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); generate(); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const rel = relationById(relationId);
  const upcoming = useMemo(() => occ
    .map((o) => ({ ...o, d: daysUntil(o.date) }))
    .filter((o) => o.d != null)
    .sort((a, b) => a.d - b.d), [occ]);

  const askWithAI = async () => {
    setAiBusy(true);
    setAiResult(null);
    const r = await askAI({
      mode: aiMode,
      brief: { relationId, intentId, dialect, name, context, length, emoji },
    });
    setAiBusy(false);
    setAiResult(r);
  };

  const download = (filename, mime, content) => {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const exportBackup = () => {
    const b = buildBackup({ favs, occ, prefs: { relation: relationId, dialect, name } });
    download(`wisal-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json', JSON.stringify(b, null, 2));
    setBackupMsg({ ok: true, text: 'اتنزّلت النسخة الاحتياطية.' });
  };
  const importBackup = async (file) => {
    if (!file) return;
    const r = parseBackup(await file.text());
    if (!r.ok) { setBackupMsg({ ok: false, text: BACKUP_ERRORS[r.error] || 'الملف مش صالح.' }); return; }
    const merged = mergeBackup({ favs, occ }, r.data);
    setFavs(merged.favs); setOcc(merged.occ);
    if (r.data.prefs.relation) setRelationId(r.data.prefs.relation);
    if (r.data.prefs.dialect) setDialect(r.data.prefs.dialect);
    if (r.data.prefs.name) setName(r.data.prefs.name);
    setBackupMsg({ ok: true, text: `اتدمجت: ${r.data.favs.length} مفضّلة و${r.data.occ.length} مناسبة${r.dropped ? ` (اتشال ${r.dropped} عنصر مش صالح)` : ''}.` });
  };

  const toggleFav = (text) => setFavs((f) => (f.includes(text) ? f.filter((x) => x !== text) : [text, ...f].slice(0, 30)));

  return (
    <>
      <header className="top">
        <div className="wrap top-in">
          <div className="brand"><span className="logo" aria-hidden="true">💗</span> <b>وصال</b> <span className="tag">Studio</span></div>
          <div className="top-actions">
            <a className="ghost small" href="https://github.com/ahmadzayan-hub/Maktab-" target="_blank" rel="noopener noreferrer">الكود</a>
            <button className="ghost small" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="بدّل الثيم">
              {theme === 'dark' ? '☀️' : '🌙'}
            </button>
          </div>
        </div>
      </header>

      <main className="wrap">
        <section className="hero">
          <h1>اكتب رسالة دافئة لأقرب ناس</h1>
          <p>
            اختار الشخص والنيّة واللهجة، وخد رسالة جاهزة تبعتها بإيدك.
            كل حاجة هنا بتشتغل <b>جوّه متصفحك</b> — من غير حساب، من غير مفتاح، ومن غير ما يطلع أي حرف للإنترنت.
          </p>
        </section>

        <div className="split">
          <section className="card" aria-label="المؤلّف">
            <Chips label="بتكتب لمين؟" options={RELATIONS} value={relationId} onChange={setRelationId} />
            <Chips label="نيّة الرسالة" options={INTENTS} value={intentId} onChange={setIntentId} />
            <Chips label="اللهجة" options={DIALECTS} value={dialect} onChange={setDialect} />

            <div className="grid2">
              <label className="field">
                <span className="lbl">اسمه أو دلعه (اختياري)</span>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder={rel.addr.replace('يا ', '')} />
              </label>
              <Chips
                label="لمسة الوقت"
                options={[{ id: 'manual', label: 'بدون' }, { id: 'morning', label: 'صباحي', emoji: '🌅' }, { id: 'evening', label: 'مسائي', emoji: '🌙' }]}
                value={slot} onChange={setSlot}
              />
            </div>

            <label className="field">
              <span className="lbl">حصل إيه؟ (اختياري — بيتحط في الرسالة زي ما هو)</span>
              <textarea value={context} onChange={(e) => setContext(e.target.value)} rows={2} placeholder="مثلاً: نجحت في الامتحان" />
            </label>

            <div className="row">
              <Chips label="الطول" options={[{ id: 'short', label: 'قصيرة' }, { id: 'warm', label: 'دافية' }]} value={length} onChange={setLength} />
              <label className="check">
                <input type="checkbox" checked={emoji} onChange={(e) => setEmoji(e.target.checked)} /> إيموجي
              </label>
            </div>

            <button className="btn block" onClick={() => generate()}>✨ اكتبلي رسالة <kbd>Ctrl + Enter</kbd></button>
          </section>

          <section className="col" aria-label="الاقتراحات" aria-live="polite">
            {items.map((it, i) => (
              <Suggestion
                key={it.text}
                item={it}
                number={i + 1}
                isFav={favs.includes(it.text)}
                onFav={() => toggleFav(it.text)}
                onRegen={() => generate(seed + 101 + i)}
              />
            ))}

            {favs.length > 0 && (
              <details className="card soft">
                <summary><b>⭐ المفضّلة</b> <span className="muted">({favs.length})</span></summary>
                <ul className="favs">
                  {favs.map((t) => (
                    <li key={t}>
                      <span>{t}</span>
                      <button className="icon" onClick={() => toggleFav(t)} title="شيل من المفضّلة">✕</button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        </div>

        <section className="card ai" aria-label="الذكاء الاصطناعي">
          <div className="ai-head">
            <h2>🧠 بالذكاء الاصطناعي <span className="muted">(اختياري)</span></h2>
            <label className="switch">
              <input type="checkbox" checked={aiOn} onChange={(e) => { setAiOn(e.target.checked); setAiResult(null); }} />
              <span>{aiOn ? 'شغّال' : 'مقفول'}</span>
            </label>
          </div>
          {!aiOn && (
            <p className="muted">
              الاقتراحات فوق محلية بالكامل. لو فعّلت الذكاء، سياق الرسالة (العلاقة والنيّة والاسم والملاحظة)
              بيتبعت للمزوّد على السيرفر عشان يكتب صياغة أحسن. مفيش حاجة بتتبعت غير وانت ضاغط الزرار.
            </p>
          )}
          {aiOn && (
            <>
              <p className="notice">
                ⚠️ الزرار ده بيبعت <b>سياق الرسالة</b> للمزوّد (Claude / ChatGPT / Copilot) على السيرفر. مفيش إرسال لأي حد — الإرسال بإيدك في واتساب.
              </p>
              {aiStatus === undefined && <p className="muted">بتأكد من الموديلات المتاحة...</p>}
              {aiStatus === null && (
                <p className="notice err">السيرفر مش متاح من هنا (تشغيل محلي من غير <code>vercel dev</code>). الاقتراحات المحلية شغّالة.</p>
              )}
              {aiStatus && aiStatus.configured === 0 && (
                <p className="notice err">مفيش موديل متظبّط على السيرفر لسه. ضيف مفتاح في إعدادات Vercel. الاقتراحات المحلية شغّالة.</p>
              )}
              {aiStatus && aiStatus.configured > 0 && (
                <p className="muted">
                  متاح دلوقتي: {aiStatus.providers.map((p) => p.label).join(' · ')}
                  {aiStatus.configured === 1 && ' — مجلس النماذج محتاج موديلين على الأقل.'}
                </p>
              )}
              <div className="row">
                <Chips
                  label="الوضع"
                  options={[
                    { id: 'fast', label: 'سريع', emoji: '⚡' },
                    ...(aiStatus && aiStatus.modes.includes('consensus') ? [{ id: 'consensus', label: `مجلس (${aiStatus.configured} نماذج + حكم)`, emoji: '🧑‍⚖️' }] : []),
                  ]}
                  value={aiMode}
                  onChange={setAiMode}
                />
              </div>
              <button className="btn block" onClick={askWithAI} disabled={aiBusy || !aiStatus || aiStatus.configured === 0}>
                {aiBusy ? '⏳ بفكّر...' : '✨ اكتبلي بالذكاء'}
              </button>
              {aiResult && !aiResult.ok && (
                <p className="notice err">{AI_ERRORS[aiResult.error] || AI_ERRORS.all_providers_failed}</p>
              )}
              {aiResult && aiResult.ok && (
                <div className="ai-out">
                  <p className="sug-text">{aiResult.text}</p>
                  <p className="muted">
                    بكتبها: <b>{aiResult.label}</b>
                    {aiResult.mode === 'consensus' && aiResult.judge && (
                      <> · اتختارت من {aiResult.candidates.length} اقتراحات
                        {aiResult.judge.method === 'llm' ? ` (الحكم: ${aiResult.judge.by})` : ' (تقييم آلي)'}
                        {aiResult.judge.reason ? ` — ${aiResult.judge.reason}` : ''}</>
                    )}
                  </p>
                  <div className="sug-actions">
                    <a className="btn" href={whatsappLink(aiResult.text)} target="_blank" rel="noopener noreferrer">📲 افتح في واتساب</a>
                    <button className="ghost" onClick={() => navigator.clipboard?.writeText(aiResult.text)}>📋 نسخ</button>
                  </div>
                  {aiResult.mode === 'consensus' && aiResult.candidates.length > 1 && (
                    <details className="cands">
                      <summary>شوف كل الاقتراحات</summary>
                      <ul>
                        {aiResult.candidates.map((c) => <li key={c.provider}><b>{c.label}:</b> {c.text}</li>)}
                      </ul>
                    </details>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        <section className="card" aria-label="المناسبات">
          <h2>🎀 مناسبات جايّة</h2>
          <p className="muted">اكتب المناسبة وتاريخها (شهر-يوم) وهنحسبلك باقي كام يوم. متخزّنة على جهازك بس.</p>
          <div className="row">
            <input value={occLabel} onChange={(e) => setOccLabel(e.target.value)} placeholder="عيد جوازنا" aria-label="اسم المناسبة" />
            <input value={occDate} onChange={(e) => setOccDate(e.target.value)} placeholder="10-02" aria-label="التاريخ شهر-يوم" inputMode="numeric" />
            <button
              className="ghost"
              onClick={() => {
                if (!occLabel.trim() || daysUntil(occDate) == null) return;
                setOcc((o) => [...o, { label: occLabel.trim(), date: occDate.trim() }]);
                setOccLabel(''); setOccDate('');
              }}
            >➕ ضيف</button>
          </div>
          {upcoming.length === 0
            ? <p className="muted">لسه مفيش مناسبات.</p>
            : (
              <ul className="occs">
                {upcoming.map((o, i) => (
                  <li key={o.label + o.date + i}>
                    <span><b>{o.label}</b> · {o.d === 0 ? 'النهاردة' : o.d === 1 ? 'بكرة' : `بعد ${o.d} يوم`}</span>
                    <span className="row tight">
                      <button className="ghost small" onClick={() => { setContext(o.label); setIntentId('congrats'); generate(); }}>✍️ اكتب</button>
                      <button className="icon" onClick={() => setOcc((x) => x.filter((_, j) => j !== i))} title="حذف">✕</button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
        </section>

        <section className="card" aria-label="النسخة الاحتياطية">
          <h2>💾 نسخة احتياطية</h2>
          <p className="muted">
            نزّل مفضّلتك ومناسباتك كملف على جهازك، وارجّعها في أي وقت — حتى على موبايل تاني.
            الملف بيتنزّل ويتفتح عندك بس، مفيش حاجة بتتبعت لأي سيرفر.
          </p>
          <div className="row">
            <button className="btn" onClick={exportBackup}>⬇️ نزّل النسخة</button>
            <label className="ghost file">
              ⬆️ ارفع نسخة
              <input type="file" accept="application/json,.json" hidden onChange={(e) => { importBackup(e.target.files[0]); e.target.value = ''; }} />
            </label>
            <button className="ghost" disabled={favs.length === 0} onClick={() => download('wisal-favorites.txt', 'text/plain', favsToText(favs))}>📄 المفضّلة كنص</button>
          </div>
          {backupMsg && <p className={'notice' + (backupMsg.ok ? '' : ' err')} role="status">{backupMsg.text}</p>}
        </section>

        <section className="card soft" aria-label="التطبيقات">
          <h2>📥 عايزها على جهازك؟</h2>
          <p className="muted">
            نسخة الموبايل والديسكتوب فيهم تعلّم أسلوبك، إدارة أشخاص، وتذكيرات —
            والذكاء الاصطناعي اختياري بمفتاح بتجيبه إنت.
          </p>
          <div className="row">
            <a className="btn" href="https://github.com/ahmadzayan-hub/Maktab-/releases/download/android-latest/wisal.apk">🤖 أندرويد (APK)</a>
            <a className="ghost" href="https://github.com/ahmadzayan-hub/Maktab-/releases/download/windows-latest/Wisal-Setup.exe">🪟 ويندوز</a>
          </div>
        </section>

        <section className="card privacy" aria-label="الخصوصية">
          <h2>🔒 إيه اللي بيحصل لبياناتك هنا؟</h2>
          <ul>
            <li><b>الاقتراحات المحلية مفيهاش أي طلب شبكة.</b> بتتألّف بكود شغّال في متصفحك.</li>
            <li><b>الذكاء اختياري ومقفول بالافتراض.</b> لو فعّلته، سياق الرسالة بيتبعت للمزوّد على السيرفر وقت ما تضغط الزرار بس. مفاتيح المزوّدين على السيرفر — مش بتوصل للمتصفح أبداً.</li>
            <li><b>اللي بتكتبه</b> (الاسم، المناسبات، المفضّلة) بيتخزّن في متصفحك بس، وبيتمسح لو مسحت بيانات الموقع.</li>
            <li><b>الإرسال بإيدك.</b> زرار واتساب بيفتح المحادثة والرسالة جاهزة — إنت اللي بتدوس Send.</li>
          </ul>
        </section>
      </main>

      <footer className="wrap foot">
        <p>وصال — مساحة خاصة لأقرب ناس. <a href="https://github.com/ahmadzayan-hub/Maktab-">المصدر على GitHub</a></p>
      </footer>
    </>
  );
}
