/* Onboarding end-to-end (Playwright / Chromium). Run: TW_CSS=/path/to/tailwind.css node tests/onboarding-e2e.js
 * Everything external is mocked (Google sign-in script, /api/*, Gemini = a stub on geminiGenerate that records what it was sent). */
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..');
const TW = process.env.TW_CSS && fs.existsSync(process.env.TW_CSS) ? fs.readFileSync(process.env.TW_CSS, 'utf8') : '';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const srv = http.createServer((q, s) => { const p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end('nf'); }
  s.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); });
let pass = 0, fail = 0; const t = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  — ' + x : '')); };

(async () => {
  await new Promise((r) => srv.listen(0, r)); const BASE = 'http://localhost:' + srv.address().port;
  const browser = await chromium.launch();
  const SESSION = { in: false };
  async function mk({ locale = 'ar-SA', me = null, seed = {}, reduced = false, gem } = {}) {
    SESSION.in = !!me;
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale, serviceWorkers: 'block', reducedMotion: reduced ? 'reduce' : 'no-preference', colorScheme: 'light' });
    await ctx.route(/cdn\.tailwindcss\.com/, (r) => r.fulfill({ contentType: 'text/javascript', body: `window.tailwind={};(function(){var s=document.createElement('style');s.textContent=${JSON.stringify(TW)};document.head.appendChild(s);})();` }));
    await ctx.route(/fonts\.(googleapis|gstatic)\.com|googleapis\.com\/v1beta|generativelanguage/, (r) => r.fulfill({ contentType: 'text/css', body: '' }));
    await ctx.route('**/api/**', (r) => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"nf"}' }));
    await ctx.route('**/api/sync/pull**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [], photos: [], has_more: false, next_cursor: null, server_time: Date.now() }) }));
    await ctx.route('**/api/sync/push', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, accepted: [], rejected: [], results: [], server_time: Date.now() }) }));
    await ctx.route('**/api/me', (r) => SESSION.in ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me || { sub: 'g1', name: 'Test User', email: 'u@example.com' }) }) : r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"unauthorized"}' }));
    await ctx.route('**/api/config', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"googleClientId":"cid.apps.googleusercontent.com"}' }));
    await ctx.route('**/accounts.google.com/gsi/client', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.google={accounts:{id:{initialize(o){window.__cb=o.callback},renderButton(w){w.innerHTML='<button id=fakeg>G</button>'},disableAutoSelect(){}}}};" }));
    await ctx.route('**/api/auth/google', (r) => { SESSION.in = true; r.fulfill({ status: 200, contentType: 'application/json', body: '{"sub":"g1"}' }); });
    await ctx.addInitScript((seed) => { try { if (location.pathname.endsWith('/index.html') || location.pathname === '/') { const d = new Date(); localStorage.setItem('last_11pm_reminder_day', `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
      if (!sessionStorage.getItem('__seeded')) { sessionStorage.setItem('__seeded', '1'); for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, JSON.stringify(v)); } } } catch (_) {} }, seed);
    const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
    page.errs = errs;
    await page.goto(BASE + '/index.html');
    return { ctx, page };
  }
  const stub = (page, replies) => page.evaluate((replies) => { window.__gcalls = []; let i = 0; window.geminiGenerate = async (o) => { window.__gcalls.push(JSON.stringify(o.messages)); const r = replies[Math.min(i++, replies.length - 1)]; if (r === 'THROW') throw new Error('offline'); return { text: typeof r === 'string' ? r : JSON.stringify(r) }; }; }, replies);
  const track = (page) => page.evaluate(() => { window.__steps = []; { const b0 = document.querySelector('#onb-card [data-step]'); if (b0) window.__steps.push(b0.dataset.step); } new MutationObserver(() => { const b = document.querySelector('#onb-card [data-step]'); const s = b && b.dataset.step; if (s && window.__steps[window.__steps.length - 1] !== s) window.__steps.push(s); }).observe(document.getElementById('onb-card'), { childList: true, subtree: true }); });
  const steps = (page) => page.evaluate(() => window.__steps);
  const step = (page) => page.evaluate(() => (document.querySelector('#onb-card [data-step]') || {}).dataset?.step || null);
  const waitStep = (page, s, to = 6000) => page.waitForFunction((s) => { const b = document.querySelector('#onb-card [data-step]'); return b && b.dataset.step === s && !document.getElementById('onb').classList.contains('hidden'); }, s, { timeout: to });
  const click = (page, act, v) => page.click(`#onb [data-act="${act}"]${v !== undefined ? `[data-v="${v}"]` : ''}`);
  const onbVisible = (page) => page.evaluate(() => { const o = document.getElementById('onb'); return !!o && !o.classList.contains('hidden'); });
  const ls = (page, k) => page.evaluate((k) => { const v = localStorage.getItem(k); return v === null ? null : JSON.parse(v); }, k);
  const fillBasics = async (page, o = {}) => { await page.fill('#f-age', o.age ?? '30'); await click(page, 'sex', o.sex || 'male'); await page.fill('#f-height', o.height ?? '175'); await page.fill('#f-weight', o.weight ?? '80'); };
  const fillTraining = async (page) => { await click(page, 'gym', 'true'); await click(page, 'days', '4'); await click(page, 'time', 'evening'); await click(page, 'activity', 'moderate'); };
  const PLAN_OK = { status: 'plan', calories: 2300, protein: 170, carbs: 250, fat: 70, training: 'Lift four evenings a week. Keep one rest day between heavy sessions. Walk daily.' };

  // ====== A. fresh profile, guest, English, no key: whole order + validation + manual edit ======
  {
    const { ctx, page } = await mk({ locale: 'en-US' });
    await page.waitForSelector('#onb:not(.hidden)', { timeout: 6000 }); await track(page);
    t('fresh profile: intro appears, dashboard hidden behind it', await onbVisible(page));
    t('welcome: first screen', await step(page) === 'welcome');
    await page.waitForTimeout(5500);
    t('welcome: STAYS until the user taps (no auto-advance after 5.5 s), with a visible button', await step(page) === 'welcome' && await page.locator('#onb .onb-welcome [data-act="skip"]').count() === 1);
    await page.click('#onb .onb-welcome [data-act="skip"]'); await waitStep(page, 'lang', 3000);
    t('language: English is the default on a non-Arabic phone, two cards', await page.evaluate(() => document.getElementById('onb').lang === 'en' && document.querySelectorAll('#onb [data-act="lang"]').length === 2));
    await click(page, 'lang', 'en');
    t('language: saved in su3rah_lang_v1', (await ls(page, 'su3rah_lang_v1')) === 'en');
    await waitStep(page, 'account'); 
    t('account: Google + guest buttons shown (not signed in)', await page.locator('#onb [data-act="google"]').count() === 1 && await page.locator('#onb [data-act="guest"]').count() === 1);
    t('account: English text', /Sign in with Google/.test(await page.innerText('#onb')) && /Continue as guest/.test(await page.innerText('#onb')));
    await click(page, 'guest'); await waitStep(page, 'name');
    t('name: empty field, never prefilled, continue disabled', await page.inputValue('#f-name') === '' && await page.isDisabled('#onb-name-go'));
    await page.fill('#f-name', 'Sam'); t('name: typing enables continue', !(await page.isDisabled('#onb-name-go')));
    await click(page, 'name-save'); await waitStep(page, 'basics');
    t('name: saved under su3rah_username', (await ls(page, 'su3rah_username')) === 'Sam');
    await click(page, 'basics-next');
    t('basics: empty submit shows 4 clear errors and stays', (await page.locator('#onb .onb-err:not(:empty)').count()) === 4 && await step(page) === 'basics', await page.locator('#onb .onb-err:not(:empty)').allInnerTexts().then((a) => a.join(' | ')));
    await fillBasics(page, { age: '12', height: '99', weight: '301' }); await click(page, 'basics-next');
    const e1 = await page.locator('#onb .onb-err:not(:empty)').allInnerTexts();
    t('basics: out-of-range age / height / weight rejected in English', e1.length === 3 && /13 and 100/.test(e1[0]) && /100 and 250/.test(e1[1]) && /30 and 300/.test(e1[2]), e1.join(' | '));
    await fillBasics(page); await click(page, 'basics-next'); await waitStep(page, 'inbody'); await click(page, 'inbody-has', 'false'); await waitStep(page, 'key');
    t('key: input is a password field, empty, never prefilled', await page.evaluate(() => { const i = document.getElementById('f-key'); return i.type === 'password' && i.value === ''; }));
    await click(page, 'key-skip'); await waitStep(page, 'goal');
    t('goal: three cards, no suggestion without a key', await page.locator('#onb [data-act="goal"]').count() === 3 && await page.locator('#onb .onb-badge').count() === 0);
    await click(page, 'goal', 'cut'); await waitStep(page, 'duration');
    t('duration: «how many months to cut» — four choices (1 / 2 / 3 / 6)', await page.locator('#onb [data-act="months"]').count() === 4 && /cut/i.test(await page.innerText('#onb .onb-h')));
    await click(page, 'months', '3'); await waitStep(page, 'training');
    await click(page, 'training-next');
    t('training: gym / activity required', (await page.locator('#onb .onb-err:not(:empty)').count()) >= 2 && await step(page) === 'training');
    await click(page, 'gym', 'true'); await click(page, 'activity', 'moderate'); await click(page, 'training-next');
    t('training: gym yes needs days + time', (await page.locator('#err-days').innerText()).length > 0 && (await page.locator('#err-time').innerText()).length > 0);
    await click(page, 'days', '4'); await click(page, 'time', 'evening'); await page.fill('#f-schedule', 'work 8 to 4'); await click(page, 'training-next');
    await waitStep(page, 'plan');
    const txt = await page.innerText('#onb');
    t('plan (no key): local calculation shown with a plain explanation', /Mifflin/.test(txt) && /kcal a day/.test(txt) && await page.locator('#onb [data-act="approve"]').count() === 1 && await page.locator('#onb [data-act="manual"]').count() === 1);
    const localCal = Number(await page.innerText('#onb .onb-kcal b'));
    t('plan (no key): cut is below TDEE (2711) and above 1500', localCal > 1500 && localCal < 2711, String(localCal));
    await click(page, 'manual');
    await page.fill('#f-m-calories', '50'); await click(page, 'manual-save');
    t('manual: invalid number blocked', (await page.locator('#err-m-calories').innerText()).length > 0);
    await page.fill('#f-m-calories', '2100'); await page.fill('#f-m-protein', '160'); await page.fill('#f-m-carbs', '210'); await page.fill('#f-m-fat', '65'); await click(page, 'manual-save');
    t('manual: saved values shown with a «Manual» badge', /Manual/.test(await page.innerText('#onb .onb-h')) && await page.innerText('#onb .onb-kcal b') === '2100');
    await click(page, 'approve'); await page.waitForSelector('#onb', { state: 'hidden' });
    const seq = await steps(page);
    t('ACCEPTANCE order (guest): welcome → lang → account → name → basics → inbody → key → goal → duration → training → plan', JSON.stringify(seq) === JSON.stringify(['welcome', 'lang', 'account', 'name', 'basics', 'inbody', 'key', 'goal', 'duration', 'training', 'plan']), seq.join('>'));
    const plan = await ls(page, 'su3rah_plan_v1');
    t('plan saved to su3rah_plan_v1, marked manual', plan && plan.calories === 2100 && plan.protein === 160 && plan.manual === true && plan.source === 'manual', JSON.stringify(plan));
    t('intro flag su3rah_intro_v2 set', !!(await ls(page, 'su3rah_intro_v2')));
    const ob = await ls(page, 'su3rah_onboarding_v1');
    t('answers saved under su3rah_onboarding_v1 (no name, no key)', ob && ob.basics.age === 30 && ob.basics.weight === 80 && ob.goal === 'cut' && ob.training.days === 4 && !/Sam|AIza/.test(JSON.stringify(ob)));
    t('dashboard: opens EMPTY (no meals, goal = approved plan)', await page.evaluate(() => state.meals.length === 0 && state.goalConfig.targetCalories === 2100 && state.goalConfig.mode === 'custom'));
    await page.reload(); await page.waitForFunction(() => typeof state !== 'undefined' && state.booted); await page.waitForTimeout(1500);
    t('returning user: straight to the dashboard, intro not shown', !(await onbVisible(page)));
    t('returning user: name and basics are not asked again', await page.evaluate(() => !document.querySelector('#onb [data-step]')));
    t('no page errors (A)', page.errs.length === 0, page.errs.join(' | '));
    await ctx.close();
  }

  // ====== B. fresh profile, new Google sign-in, Arabic, consent gate, Gemini key + suggestion + plan ======
  {
    const { ctx, page } = await mk({ locale: 'ar-SA' });
    await page.waitForSelector('#onb:not(.hidden)', { timeout: 6000 }); await track(page); await stub(page, [{ goal: 'cut', reason: 'وزنك أعلى من المعتاد لطولك.' }, PLAN_OK]);
    t('welcome: Arabic dir + reduced greeting cycle element', await page.evaluate(() => document.getElementById('onb').dir === 'rtl' && !!document.querySelector('.onb-mark')));
    await page.click('#onb .onb-welcome');   // tap to skip
    await waitStep(page, 'lang', 1500);
    t('welcome: tap skips immediately', true);
    t('language: Arabic is the default on an Arabic phone', await page.evaluate(() => document.getElementById('onb').lang === 'ar'));
    await click(page, 'lang', 'ar'); await waitStep(page, 'account');
    await click(page, 'google');
    t('google: «جاري تسجيل الدخول» shown, retry hidden for the first 10 s', /جاري تسجيل الدخول/.test(await page.innerText('#onb')) && await page.locator('#onb-retry').isHidden());
    await page.waitForSelector('#fakeg', { timeout: 6000 });
    t('google: the existing sign-in sheet opens above the intro', await page.evaluate(() => { const m = document.getElementById('modal-signin'); return !m.classList.contains('hidden') && Number(getComputedStyle(m).zIndex) > Number(getComputedStyle(document.getElementById('onb')).zIndex); }));
    await page.waitForTimeout(10300);
    t('google: after 10 s a retry button appears', await page.locator('#onb-retry').isVisible());
    await page.evaluate(() => window.__cb({ credential: 'abc' }));
    await waitStep(page, 'consent', 30000);
    t('consent: shown after a NEW Google sign-in', true);
    t('consent: states cloud storage + encrypted key + policy link', /السحابة/.test(await page.innerText('#onb')) && /مشفّراً/.test(await page.innerText('#onb')) && await page.locator('#onb a[href="privacy.html"]').count() === 1);
    t('consent gate: «متابعة» disabled until the box is ticked', await page.isDisabled('#onb-consent-go'));
    await page.evaluate(() => document.querySelector('#onb [data-act="consent-next"]').click());
    t('consent gate: forced click while disabled does not advance', await step(page) === 'consent');
    await page.check('#f-consent'); t('consent gate: ticking enables it', !(await page.isDisabled('#onb-consent-go')));
    await click(page, 'consent-next'); await waitStep(page, 'name');
    await page.fill('#f-name', 'عبدالله'); await click(page, 'name-save'); await waitStep(page, 'basics');
    await fillBasics(page); await click(page, 'basics-next'); await waitStep(page, 'inbody'); await click(page, 'inbody-has', 'false'); await waitStep(page, 'key');
    t('key: Arabic sub-text', /مجاني من Google AI Studio، ويشغّل المدرب وخطتك\./.test(await page.innerText('#onb')));
    await page.fill('#f-key', 'short'); await click(page, 'key-save');
    t('key: a too-short key is refused', (await page.locator('#err-key').innerText()).length > 0 && await step(page) === 'key');
    await page.fill('#f-key', 'AIzaSyFAKE-FAKE-FAKE-FAKE-FAKE-1234567'); await click(page, 'key-save'); await waitStep(page, 'goal');
    t('key: saved through the existing path (state + storage), input cleared', await page.evaluate(() => state.apiKey.startsWith('AIzaSyFAKE') && JSON.parse(localStorage.getItem('su3rah_gemini_api_key')).startsWith('AIzaSyFAKE') && document.getElementById('settings-api-key-input').value === ''));
    await page.waitForSelector('#onb .onb-badge', { timeout: 5000 });
    t('goal: Gemini suggestion badge + reason on the cut card; user still free to choose', /وزنك أعلى/.test(await page.innerText('#onb [data-v="cut"]')));
    const g1 = JSON.parse((await page.evaluate(() => window.__gcalls))[0]);
    t('goal request: system instruction exact; only saved basics sent', g1[0].content.startsWith('Use only the data provided. Never guess body data or schedule. If the gym schedule is missing, ask one short question first. Respond in the selected language, under 150 words.') && JSON.parse(g1[1].content).age === 30 && !('goal' in JSON.parse(g1[1].content)));
    await click(page, 'goal', 'maintain'); await waitStep(page, 'training');
    await fillTraining(page); await click(page, 'training-next'); await waitStep(page, 'plan');
    await page.waitForSelector('#onb [data-act="approve"]', { timeout: 6000 });
    const gp = JSON.parse((await page.evaluate(() => window.__gcalls))[1]);
    const sent = gp[1].content;
    t('plan request: no key, no name, no email ever sent', !/AIza|عبدالله|u@example|apiKey/.test(JSON.stringify(gp)) && JSON.parse(sent).gym_days_per_week === 4 && JSON.parse(sent).goal === 'maintain', sent);
    t('plan (Gemini, in bounds): accepted numbers shown, no estimate note', await page.innerText('#onb .onb-kcal b') === '2300' && !/تقديرية/.test(await page.innerText('#onb')) && /Lift four evenings/.test(await page.innerText('#onb')));
    await click(page, 'approve'); await page.waitForSelector('#onb', { state: 'hidden' });
    const seq = await steps(page);
    t('ACCEPTANCE order (Google): welcome → lang → account → consent → name → basics → inbody → key → goal → training → plan', JSON.stringify(seq) === JSON.stringify(['welcome', 'lang', 'account', 'consent', 'name', 'basics', 'inbody', 'key', 'goal', 'training', 'plan']), seq.join('>'));
    const plan = await ls(page, 'su3rah_plan_v1');
    t('plan: source gemini, not manual', plan && plan.source === 'gemini' && plan.manual === false && plan.calories === 2300);
    t('goal profile follows the plan (ratios)', await page.evaluate(() => state.goalConfig.targetCalories === 2300 && state.goalConfig.mode === 'maintain'));
    t('no page errors (B)', page.errs.length === 0, page.errs.join(' | '));
    await ctx.close();
  }

  // ====== C. Gemini numbers outside the bounds → local numbers + note; and one question card ======
  {
    const { ctx, page } = await mk({ seed: { su3rah_lang_v1: 'ar', su3rah_gemini_api_key: 'AIzaSyFAKE-FAKE-FAKE-FAKE-FAKE-1234567', su3rah_username: 'سالم', su3rah_onboarding_v1: { v: 1, inbody: { has: false }, basics: { age: 30, sex: 'male', height: 175, weight: 80 }, goal: 'cut', training: { gym: true, days: 4, time: 'evening', activity: 'moderate' } } } });
    await page.waitForSelector('#onb:not(.hidden)', { timeout: 6000 }); await track(page);
    await stub(page, [{ goal: 'cut', reason: 'ok' }, { status: 'ask', question: 'أي أيام تتمرن؟' }, { status: 'plan', calories: 1100, protein: 200, carbs: 50, fat: 40, training: 'خطة تجريبية.' }]);
    t('lang already chosen: welcome + language are skipped (once only)', await step(page) === 'account');
    await click(page, 'guest'); await waitStep(page, 'name');
    t('name: saved name → «اسمك سالم، تبغى تغيّره؟» with two buttons, no input', /اسمك سالم، تبغى تغيّره؟/.test(await page.innerText('#onb')) && await page.locator('#f-name').count() === 0 && await page.locator('[data-act="name-keep"]').count() === 1 && await page.locator('[data-act="name-change"]').count() === 1);
    await click(page, 'name-change'); await page.waitForSelector('#f-name');
    t('name: «أيوه، غيّره» shows an empty field (not prefilled)', await page.inputValue('#f-name') === '');
    await page.fill('#f-name', 'نورة'); await click(page, 'name-save');
    t('name: changed name saved', (await ls(page, 'su3rah_username')) === 'نورة');
    await waitStep(page, 'goal'); t('basics already saved + key already saved: both steps skipped (name → goal)', true);
    await click(page, 'goal', 'cut'); await waitStep(page, 'duration'); await click(page, 'months', '2'); await waitStep(page, 'training');
    await fillTraining(page); await click(page, 'training-next');
    await page.waitForSelector('#f-ask', { timeout: 6000 });
    t('Gemini needs a detail → ONE question card, waits for the answer', /أي أيام تتمرن؟/.test(await page.innerText('#onb')) && await page.isDisabled('#onb-ask-go'));
    await page.fill('#f-ask', 'الأحد والثلاثاء'); await click(page, 'ask-send');
    await page.waitForSelector('#onb [data-act="approve"]', { timeout: 6000 });
    const second = JSON.parse((await page.evaluate(() => window.__gcalls))[2]);
    t('the answer is sent back with the saved data', /الأحد والثلاثاء/.test(second[1].content) && /extra_answers/.test(second[1].content));
    t('out of bounds (1100 kcal): LOCAL numbers + the estimate note', /الأرقام المعروضة تقديرية، راجع مختص إذا تبغى دقة أعلى\./.test(await page.innerText('#onb')) && Number(await page.innerText('#onb .onb-kcal b')) > 1500 && await page.innerText('#onb .onb-kcal b') !== '1100');
    await click(page, 'approve'); await page.waitForSelector('#onb', { state: 'hidden' });
    const plan = await ls(page, 'su3rah_plan_v1'); t('saved plan is the local one (source local)', plan.source === 'local' && plan.calories > 1500, JSON.stringify(plan));
    await ctx.close();
  }

  // ====== C2. InBody «yes» + Gemini asks several questions with quick-answer chips ======
  {
    const { ctx, page } = await mk({ seed: { su3rah_lang_v1: 'ar', su3rah_gemini_api_key: 'AIzaSyFAKE-FAKE-FAKE-FAKE-FAKE-1234567', su3rah_username: 'سالم', su3rah_onboarding_v1: { v: 1, basics: { age: 30, sex: 'male', height: 155, weight: 200 } } } });
    await page.waitForSelector('#onb:not(.hidden)', { timeout: 6000 }); await track(page);
    await stub(page, [{ goal: 'cut', reason: 'ok' },
      { status: 'ask', question: 'عندك أمراض مزمنة؟', options: ['لا', 'سكري', 'ضغط', 'أخرى'] },
      { status: 'ask', question: 'كم وجبة باليوم؟', options: ['2', '3', '4'] },
      { status: 'plan', calories: 1650, protein: 140, carbs: 150, fat: 55, training: 'مشي خفيف يومياً.', nutrition: 'ثلاث وجبات متوازنة وتقليل السكريات.', outlook: 'تقريباً ٦ كجم خلال ٣ أشهر ويمكنك التعديل لاحقاً.' }]);
    await click(page, 'guest'); await waitStep(page, 'name'); await click(page, 'name-keep'); await waitStep(page, 'inbody');
    t('InBody: question shown once, yes / no, fields hidden until «yes»', await page.locator('#onb [data-act="inbody-has"]').count() === 2 && await page.locator('#ib-more').isHidden());
    await click(page, 'inbody-has', 'true');
    t('InBody yes: fat / muscle / BMR fields appear', await page.locator('#ib-more').isVisible() && await page.locator('#f-ib-fat').count() === 1);
    await click(page, 'inbody-next');
    t('InBody yes with nothing typed → asks for at least one value', (await page.locator('#err-ib-one').innerText()).length > 0 && await step(page) === 'inbody');
    await page.fill('#f-ib-fat', '99'); await click(page, 'inbody-next');
    t('InBody: out-of-range fat % blocked', (await page.locator('#err-ib-fat').innerText()).length > 0);
    await page.fill('#f-ib-fat', '52'); await page.fill('#f-ib-muscle', '38'); await click(page, 'inbody-next'); await waitStep(page, 'goal');
    await click(page, 'goal', 'cut'); await waitStep(page, 'duration'); await click(page, 'months', '3'); await waitStep(page, 'training');
    await fillTraining(page); await click(page, 'training-next');
    await page.waitForSelector('#f-ask', { timeout: 6000 });
    t('Gemini question 1 shows quick-answer chips + a free field', await page.locator('#onb [data-act="ask-opt"]').count() === 4 && await page.locator('#f-ask').count() === 1 && /أمراض مزمنة/.test(await page.innerText('#onb')));
    await page.locator('#onb [data-act="ask-opt"]').nth(1).click();
    await page.waitForFunction(() => /كم وجبة/.test(document.getElementById('onb').innerText), null, { timeout: 6000 });
    t('Gemini may ask a SECOND question (more than before)', await page.locator('#onb [data-act="ask-opt"]').count() === 3);
    await page.locator('#onb [data-act="ask-opt"]').nth(1).click();
    await page.waitForSelector('#onb [data-act="approve"]', { timeout: 6000 });
    const calls = await page.evaluate(() => window.__gcalls);
    const planCall = JSON.parse(calls[1])[1].content, last = JSON.parse(calls[3])[1].content;
    t('InBody values + months reach Gemini', /body_fat_percent":52/.test(planCall) && /skeletal_muscle_kg":38/.test(planCall) && /goal_months":3/.test(planCall));
    t('both quick answers are sent back with their questions', /سكري/.test(last) && /عندك أمراض مزمنة/.test(last) && /"answer":"3"/.test(last));
    const txt = await page.innerText('#onb');
    t("plan shows Gemini's numbers (1650, not the formula), nutrition advice, outlook and the «edit later» note", await page.innerText('#onb .onb-kcal b') === '1650' && /ثلاث وجبات متوازنة/.test(txt) && /٦ كجم خلال ٣ أشهر/.test(txt) && /الإعدادات/.test(txt) && !/الأرقام المعروضة تقديرية/.test(txt));
    await click(page, 'approve'); await page.waitForSelector('#onb', { state: 'hidden' });
    const plan = await ls(page, 'su3rah_plan_v1'); t('saved plan is Gemini\'s (source gemini) with the answers kept', plan.source === 'gemini' && plan.calories === 1650 && Array.isArray(plan.answers) && plan.answers.length === 2, JSON.stringify(plan).slice(0, 200));
    t('InBody answers saved once in the onboarding record', (await ls(page, 'su3rah_onboarding_v1')).inbody.fat === 52);
    await ctx.close();
  }

  // ====== D. Gemini unreachable → local calculation, nothing breaks ======
  {
    const { ctx, page } = await mk({ seed: { su3rah_lang_v1: 'en', su3rah_gemini_api_key: 'AIzaSyFAKE-FAKE-FAKE-FAKE-FAKE-1234567', su3rah_username: 'Sam', su3rah_onboarding_v1: { v: 1, inbody: { has: false }, basics: { age: 30, sex: 'female', height: 165, weight: 60 }, goal: 'bulk', training: { gym: false, activity: 'light' } } } });
    await page.waitForSelector('#onb:not(.hidden)', { timeout: 6000 }); await stub(page, ['THROW']);
    await click(page, 'guest'); await waitStep(page, 'name'); await click(page, 'name-keep'); await waitStep(page, 'goal');
    t('goal: Gemini failure → three cards + friendly note, no suggestion', await page.locator('#onb [data-act="goal"]').count() === 3 && /couldn't reach Gemini/.test(await page.innerText('#onb')) && await page.locator('#onb .onb-badge').count() === 0);
    await click(page, 'goal', 'bulk'); await waitStep(page, 'duration'); await click(page, 'months', '6'); await waitStep(page, 'training');
    await click(page, 'gym', 'false'); await click(page, 'activity', 'light'); await click(page, 'training-next'); await page.waitForSelector('#onb [data-act="approve"]', { timeout: 6000 });
    t('plan: Gemini failure → local numbers with an explanation', /on-device calculation/.test(await page.innerText('#onb')) && Number(await page.innerText('#onb .onb-kcal b')) > 1200);
    await ctx.close();
  }

  // ====== E. signed-in user after the update ======
  {
    const { ctx, page } = await mk({ me: { sub: 'g1', name: 'Test', email: 'u@example.com' }, seed: { su3rah_username: 'عبدالله', su3rah_first_run_done: 1, su3rah_meals_db: [{ id: 'meal_1700000000001', date: '2020-01-01', time: '08:00', title: 'قديمة', calories: 100, protein: 1, carbs: 1, fats: 1 }] } });
    await page.waitForSelector('#onb:not(.hidden)', { timeout: 6000 }); await track(page);
    await click(page, 'skip'); await waitStep(page, 'lang', 1500); await click(page, 'lang', 'ar'); await waitStep(page, 'account');
    const txt = await page.innerText('#onb');
    t('signed in: warm message, «أكمل» + «تغيير الإيميل», NO sign-in buttons', /أهلاً بك في سُعرة! انت مسجل دخولك بالفعل\. تبغى تغيّر الإيميل، ولا تكمل؟/.test(txt) && await page.locator('[data-act="continue"]').count() === 1 && await page.locator('[data-act="change-email"]').count() === 1 && await page.locator('[data-act="google"]').count() === 0 && await page.locator('[data-act="guest"]').count() === 0);
    await click(page, 'change-email');
    t('«تغيير الإيميل» opens the account settings, intro tucked away, resume pill shown', !(await onbVisible(page)) && await page.evaluate(() => !document.getElementById('onb-resume').hidden && document.getElementById('tab-settings').classList.contains('active')));
    await page.click('#onb-resume'); await waitStep(page, 'account');
    await click(page, 'continue'); await waitStep(page, 'name');
    t('no new Google sign-in → no consent step', !(await steps(page)).includes('consent'));
    t('saved name asked once as a question', /اسمك عبدالله، تبغى تغيّره؟/.test(await page.innerText('#onb')));
    await click(page, 'name-keep'); await waitStep(page, 'basics');
    t('existing user data is untouched by the intro', await page.evaluate(() => state.meals.some((m) => m.title === 'قديمة')));
    await ctx.close();
  }

  // ====== F. returning user: straight to the dashboard ======
  {
    const { ctx, page } = await mk({ me: {}, seed: { su3rah_intro_v2: 1, su3rah_username: 'عبدالله', su3rah_onboarding_v1: { v: 1, inbody: { has: false }, basics: { age: 30, sex: 'male', height: 175, weight: 80 } } } });
    await page.waitForFunction(() => typeof state !== 'undefined' && state.booted); await page.waitForTimeout(2000);
    t('returning signed-in user: no intro, no name prompt, dashboard', !(await onbVisible(page)) && await page.evaluate(() => document.getElementById('modal-name').classList.contains('hidden')));
    t('settings still offers plan / email / language', await page.locator('#btn-edit-plan').count() === 1 && await page.locator('#btn-change-email').count() === 1 && await page.locator('#set-name-input').count() === 1);
    await page.evaluate(() => Su3rahOnb.editPlan()); await waitStep(page, 'goal');
    t('Settings → «تعديل الخطة» re-opens the flow without re-asking name or basics', await onbVisible(page) && !(await page.innerText('#onb')).includes('العمر'));
    await ctx.close();
  }

  // ====== G. reduced motion ======
  {
    const { ctx, page } = await mk({ reduced: true });
    await page.waitForSelector('#onb:not(.hidden)', { timeout: 6000 });
    await page.waitForTimeout(4500);
    t('reduced motion: welcome stays static (no auto-advance, no animation), button to continue', await step(page) === 'welcome' && await page.evaluate(() => getComputedStyle(document.querySelector('.onb-stroke')).animationName === 'none'));
    await click(page, 'skip'); await waitStep(page, 'lang', 1500);
    await ctx.close();
  }

  await browser.close(); srv.close();
  console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
