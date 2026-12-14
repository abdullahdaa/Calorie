// Onboarding logic (pure): step order, consent gate, name gate, validation ranges, Gemini safety check, payload whitelist, i18n parity.
// Run: node tests/onboarding-core.test.mjs   — the core is read straight out of index.html (<script id="onb-core">).
import fs from 'node:fs'; import vm from 'node:vm'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
const src = html.match(/<script id="onb-core">([\s\S]*?)<\/script>/)[1];
const sandbox = {}; vm.createContext(sandbox); vm.runInContext(src, sandbox);
const C = sandbox.Su3rahOnbCore;
let pass = 0, fail = 0;
const t = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  — ' + extra : '')); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- storage keys (new keys only, exact names) ----
t('keys: exact new names', eq(C.KEYS, { onboarding: 'su3rah_onboarding_v1', lang: 'su3rah_lang_v1', intro: 'su3rah_intro_v2', plan: 'su3rah_plan_v1' }));

// ---- step order ----
const FULL = ['welcome', 'lang', 'account', 'consent', 'name', 'basics', 'inbody', 'key', 'goal', 'training', 'plan'];
t('order: fresh profile + new Google sign-in, terms not yet accepted = full order', eq(C.stepsFor({ newGoogle: true, termsOk: false }), FULL), C.stepsFor({ newGoogle: true, termsOk: false }).join('>'));
t('order: a signed-in account that already accepted the terms (server) is not asked again', !C.stepsFor({ signedIn: true, termsOk: true }).includes('consent') && !C.stepsFor({ newGoogle: true, termsOk: true }).includes('consent'));
t('order: a guest is never asked the terms', !C.stepsFor({ termsOk: false }).includes('consent'));
t('order: guest skips consent only', eq(C.stepsFor({ newGoogle: false }), FULL.filter((s) => s !== 'consent')));
t('order: saved basics are not asked again', !C.stepsFor({ newGoogle: true, basicsValid: true }).includes('basics'));
t('order: a saved Gemini key skips the key step', !C.stepsFor({ hasKey: true }).includes('key'));
t('order: language already chosen → no welcome / language again', eq(C.stepsFor({ langSet: true }).slice(0, 2), ['account', 'name']));
t('order: nextStep walks the full list', FULL.slice(0, -1).every((s, i) => C.nextStep(s, { newGoogle: true, termsOk: false }) === FULL[i + 1]) && C.nextStep('plan', { newGoogle: true, termsOk: false }) === null);
t('order: nextStep still works right after basics were saved (basics no longer apply)', C.nextStep('basics', { newGoogle: true, basicsValid: true }) === 'inbody' && C.nextStep('basics', { newGoogle: true, basicsValid: true, inbodyAnswered: true }) === 'key' && C.nextStep('key', { hasKey: true }) === 'goal' && C.nextStep('plan', {}) === null);
t('restored: account with a cloud plan skips name/basics/inbody/goal/duration/training/plan', eq(C.stepsFor({ restored: true, newGoogle: true, langSet: true, hasKey: true, goal: 'cut' }), ['account']));
t('restored: still asks the terms when not accepted, and the key when missing', eq(C.stepsFor({ restored: true, signedIn: true, langSet: true, termsOk: false }), ['account', 'consent', 'key']));
t('restored: a new Google sign-in alone does not re-ask consent', !C.stepsFor({ restored: true, newGoogle: true }).includes('consent'));
t('restored: after account with nothing left → finish (nextStep null)', C.nextStep('account', { restored: true, hasKey: true }) === null);
t('skip: «تخطّي» is on every question step, never on welcome / language / account / consent', ['name','basics','inbody','key','goal','duration','training','plan'].every((s) => C.SKIPPABLE.includes(s)) && ['welcome','lang','account','consent'].every((s) => !C.SKIPPABLE.includes(s)));
t('not restored: guest still gets every question', ['name', 'basics', 'goal', 'training', 'plan'].every((s) => C.stepsFor({ restored: false }).includes(s)));
t('order: signed-in (no new Google) goes account → name', C.nextStep('account', { newGoogle: false }) === 'name');

// ---- consent gate ----
t('consent: unchecked blocks', C.consentGate(false).canContinue === false && C.consentGate(undefined).canContinue === false && C.consentGate(null).canContinue === false);
t('consent: checked passes', C.consentGate(true).canContinue === true);

// ---- name gate ----
let g = C.nameGate({ saved: 'عبدالله' });
t('name: saved name → confirm mode, not asked again', g.mode === 'confirm' && g.canContinue && g.name === 'عبدالله');
g = C.nameGate({ saved: 'عبدالله', wantChange: true, typed: '' });
t('name: «أيوه، غيّره» → input mode, empty blocks', g.mode === 'input' && !g.canContinue);
g = C.nameGate({ saved: 'عبدالله', wantChange: true, typed: ' سالم ' });
t('name: changed name is trimmed and accepted', g.canContinue && g.name === 'سالم');
g = C.nameGate({ saved: '', typed: '' });
t('name: no saved name → input, empty blocked', g.mode === 'input' && !g.canContinue);
t('name: no saved name, typed → accepted', C.nameGate({ saved: '', typed: 'نورة' }).canContinue);
t('name: whitespace-only blocked', !C.nameGate({ saved: '', typed: '    ' }).canContinue);
t('name: capped at 40 chars', C.nameGate({ saved: '', typed: 'ا'.repeat(60) }).canContinue === false);

// ---- validation ranges ----
const B = (o) => C.validateBasics(Object.assign({ age: 30, sex: 'male', height: 175, weight: 80 }, o));
t('basics: valid', B({}).ok);
t('age: 13 and 100 accepted', B({ age: 13 }).ok && B({ age: 100 }).ok);
t('age: 12 and 101 rejected with a message key', B({ age: 12 }).errors.age === 'err_age' && B({ age: 101 }).errors.age === 'err_age');
t('age: decimals / text / empty rejected', !B({ age: 25.5 }).ok && !B({ age: 'abc' }).ok && !B({ age: '' }).ok);
t('height: 100 and 250 accepted; 99 / 251 rejected', B({ height: 100 }).ok && B({ height: 250 }).ok && B({ height: 99 }).errors.height === 'err_height' && B({ height: 251 }).errors.height === 'err_height');
t('weight: 30 and 300 accepted; 29 / 301 rejected', B({ weight: 30 }).ok && B({ weight: 300 }).ok && B({ weight: 29 }).errors.weight === 'err_weight' && B({ weight: 301 }).errors.weight === 'err_weight');
t('sex: required, male / female only', B({ sex: '' }).errors.sex === 'err_sex' && B({ sex: 'x' }).errors.sex === 'err_sex' && B({ sex: 'female' }).ok);
t('digits: Arabic-Indic numerals are understood', B({ age: '٣٠', height: '١٧٥', weight: '٨٠٫٥' }).ok && B({ weight: '٨٠٫٥' }).values.weight === 80.5);
t('basics: all fields required (everything empty → 4 errors)', Object.keys(C.validateBasics({}).errors).length === 4);
const T = (o) => C.validateTraining(Object.assign({ gym: true, days: 3, time: 'evening', activity: 'moderate' }, o));
t('training: valid with gym', T({}).ok);
t('training: gym answer required', T({ gym: undefined }).errors.gym === 'err_gym');
t('training: gym yes → days 1–7 and time required', T({ days: 0 }).errors.days === 'err_days' && T({ days: 8 }).errors.days === 'err_days' && T({ days: 1 }).ok && T({ days: 7 }).ok && T({ time: undefined }).errors.time === 'err_time' && T({ time: 'night' }).errors.time === 'err_time');
t('training: gym no → days / time not needed', T({ gym: false, days: undefined, time: undefined }).ok);
t('training: activity required, four levels', T({ activity: undefined }).errors.activity === 'err_act' && ['sedentary', 'light', 'moderate', 'active'].every((a) => T({ activity: a }).ok));
t('manual plan: ranges', C.validateManual({ calories: 2000, protein: 150, carbs: 200, fat: 60 }).ok && !C.validateManual({ calories: 100, protein: 1, carbs: 1, fat: 1 }).ok && !C.validateManual({ calories: 2000, protein: -1, carbs: 1, fat: 1 }).ok);

// ---- local estimate (Mifflin–St Jeor × activity) ----
const male = { age: 30, sex: 'male', height: 175, weight: 80 }, female = { age: 30, sex: 'female', height: 165, weight: 60 };
t('bmr: male 30y 175cm 80kg = 1748.75', Math.abs(C.bmr(male) - 1748.75) < 0.01, String(C.bmr(male)));
t('bmr: female 30y 165cm 60kg = 1320.25', Math.abs(C.bmr(female) - 1320.25) < 0.01);
t('tdee: multipliers 1.2 / 1.375 / 1.55 / 1.725', C.tdee(male, 'sedentary') === Math.round(1748.75 * 1.2) && C.tdee(male, 'light') === Math.round(1748.75 * 1.375) && C.tdee(male, 'moderate') === Math.round(1748.75 * 1.55) && C.tdee(male, 'active') === Math.round(1748.75 * 1.725));
const lp = C.localPlan(male, 'cut', 'moderate');
t('local plan: cut is below TDEE, above the 1500 floor, macros add up', lp.calories < lp.tdee && lp.calories > 1500 && Math.abs(lp.protein * 4 + lp.carbs * 4 + lp.fat * 9 - lp.calories) < 25, JSON.stringify(lp));
t('local plan: bulk above TDEE', C.localPlan(male, 'bulk', 'moderate').calories > C.tdee(male, 'moderate'));
t('local plan: never below the floor (small woman cutting)', C.localPlan({ age: 60, sex: 'female', height: 150, weight: 40 }, 'cut', 'sedentary').calories > 1200);

// ---- the check on Gemini's numbers ----
const ctxM = { basics: male, goal: 'cut', activity: 'moderate' }; const TD = C.tdee(male, 'moderate');   // 2711
const mk = (cal) => ({ calories: cal, protein: Math.round(cal * 0.3 / 4), carbs: Math.round(cal * 0.45 / 4), fat: Math.round(cal * 0.25 / 9) });
t('check: in range (−15 % cut) accepted', C.checkPlan(mk(Math.round(TD * 0.85)), ctxM).accepted === true);
t('check: exactly on the −20 % and +20 % edges accepted', C.checkPlan(mk(Math.ceil(TD * 0.8)), ctxM).accepted && C.checkPlan(mk(Math.floor(TD * 1.2)), ctxM).accepted);
t('check: Gemini decides — a plan far from the formula (−30 % / +30 %) is accepted, only absurd (>6000) or unsafe (<= floor) numbers are refused', C.checkPlan(mk(Math.floor(TD * 0.7)), ctxM).accepted && C.checkPlan(mk(Math.ceil(TD * 1.3)), ctxM).accepted && C.checkPlan(mk(7000), ctxM).reason === 'range');
t('check: crash diet (1000 kcal) rejected', C.checkPlan(mk(1000), ctxM).accepted === false);
t('check: man at 1500 kcal rejected (must be ABOVE 1500), 1501 on a low TDEE passes the floor', C.checkPlan(mk(1500), { basics: male, goal: 'cut', activity: 'sedentary' }).reason !== 'ok');
const smallM = { age: 50, sex: 'male', height: 160, weight: 50 };   // TDEE sedentary ≈ 1.2*(500+1000-250+5)=1506
t('check: man floor — 1500 → floor, 1520 → floor passes', (() => { const c = { basics: smallM, goal: 'maintain', activity: 'sedentary' }; return C.checkPlan(mk(1500), c).reason === 'floor' && C.checkPlan(mk(1520), c).accepted; })());
const smallF = { age: 50, sex: 'female', height: 150, weight: 45 };   // TDEE sedentary ≈ 1.2*(450+937.5-250-161)=1171
t('check: woman floor — 1200 is rejected, even if inside ±20 % of TDEE', (() => { const c = { basics: smallF, goal: 'maintain', activity: 'light' }; const td = C.tdee(smallF, 'light'); return C.checkPlan(mk(1200), c).reason === 'floor' && td * 1.2 > 1200; })());
t('check: woman 1250 accepted when inside the band', (() => { const c = { basics: smallF, goal: 'maintain', activity: 'light' }; return C.checkPlan(mk(1250), c).accepted; })());
t('check: bulk — +10 % and +40 % both accepted (no formula band)', C.checkPlan(mk(Math.round(TD * 1.1)), { ...ctxM, goal: 'bulk' }).accepted && C.checkPlan(mk(Math.round(TD * 1.4)), { ...ctxM, goal: 'bulk' }).accepted);
// Obesity (BMI >= 30): the full body weight must not drive calories / protein (155 cm, 200 kg used to get 2940 kcal, 294 g protein on a cut).
const big = { age: 19, sex: 'male', height: 155, weight: 200 };
const bigCut = C.localPlan(big, 'cut', 'sedentary');
t('obese: BMI and adjusted weight (ideal + 25 % of the excess)', C.isObese(big) && Math.abs(C.bmi(big) - 83.2) < 0.1 && C.effWeight(big) > 80 && C.effWeight(big) < 100, 'adj ' + C.effWeight(big).toFixed(1));
t('obese 155 cm / 200 kg, cut: about 1500-1800 kcal, not ~3000', bigCut.calories >= 1500 && bigCut.calories <= 1800, JSON.stringify(bigCut));
t('obese cut: protein 100-190 g (not 294), carbs lower than protein x 1.2, macros add up', bigCut.protein >= 100 && bigCut.protein <= 190 && bigCut.carbs < bigCut.protein * 1.2 && Math.abs(bigCut.protein * 4 + bigCut.carbs * 4 + bigCut.fat * 9 - bigCut.calories) < 25);
t('obese woman cut stays above the 1200 floor', C.localPlan({ age: 30, sex: 'female', height: 155, weight: 200 }, 'cut', 'sedentary').calories > 1200);
t('obese: a sensible Gemini plan (1600 kcal) is ACCEPTED, not replaced by the formula', C.checkPlan({ calories: 1600, protein: 140, carbs: 140, fat: 53 }, { basics: big, goal: 'cut', activity: 'sedentary' }).accepted === true);
t('non-obese people are unchanged (BMI < 30 uses the real weight)', C.effWeight(male) === male.weight && !C.isObese(male));
t('check: garbage (NaN, missing, negative, strings) rejected', [null, {}, { calories: NaN, protein: 1, carbs: 1, fat: 1 }, { calories: 2000, protein: -5, carbs: 1, fat: 1 }, { calories: '2000', protein: 1, carbs: 1, fat: 1 }].every((x) => C.checkPlan(x, ctxM).accepted === false));
t('check: macros that do not add up to the calories rejected', C.checkPlan({ calories: 2300, protein: 10, carbs: 10, fat: 5 }, ctxM).reason === 'macros');
t('check: the note text is exactly the required Arabic sentence', C.NOTE.ar === 'الأرقام المعروضة تقديرية، راجع مختص إذا تبغى دقة أعلى.');

// ---- Gemini contract ----
t('gemini: system instruction is exactly as specified', C.SYSTEM === 'Use only the data provided. Never guess body data or schedule. If the gym schedule is missing, ask one short question first. Respond in the selected language, under 150 words.');
const full = { age: 30, sex: 'male', height: 175, weight: 80, goal: 'cut', gym: true, days: 4, time: 'evening', activity: 'moderate', schedule: 'دوام 8-4', name: 'عبدالله', apiKey: 'AIzaSECRET', email: 'a@b.c', token: 'x' };
const pp = C.buildPayload('plan', full, 'ar', [{ q: 'متى؟', a: 'مساءً' }]); const ps = JSON.stringify(pp);
t('payload: only whitelisted saved answers', eq(Object.keys(pp).sort(), ['age', 'daily_activity', 'extra_answers', 'goal', 'goes_to_gym', 'gym_days_per_week', 'gym_time', 'height_cm', 'language', 'schedule_note', 'sex', 'weight_kg'].sort()));
t('payload: never carries the key, name, email or tokens', !/AIzaSECRET|عبدالله|a@b\.c|apiKey|token/.test(ps));
t('payload: goal task sends only the basics', eq(Object.keys(C.buildPayload('goal', full, 'en')).sort(), ['age', 'height_cm', 'language', 'sex', 'weight_kg']));
t('payload: no gym → no days / time', !('gym_days_per_week' in C.buildPayload('plan', { ...full, gym: false }, 'ar')));
// InBody + Gemini questions
t('order: InBody is asked once — skipped when already answered', C.stepsFor({ newGoogle: true }).includes('inbody') && !C.stepsFor({ newGoogle: true, inbodyAnswered: true }).includes('inbody'));
t('inbody: «no» is valid with nothing else', C.validateInBody({ has: false }).ok && eq(C.validateInBody({ has: false }).values, { has: false }));
t('inbody: yes needs at least one value; unanswered yes/no is refused', C.validateInBody({ has: true }).errors.one === 'err_inbody_one' && C.validateInBody({}).errors.has === 'err_inbody');
t('inbody: ranges (fat 2-70, muscle 5-80, bmr 800-4500) and Arabic digits', C.validateInBody({ has: true, fat: '٤٥٫٥' }).values.fat === 45.5 && C.validateInBody({ has: true, fat: 90 }).errors.fat === 'err_inbody_fat' && C.validateInBody({ has: true, muscle: 3 }).errors.muscle === 'err_inbody_muscle' && C.validateInBody({ has: true, bmr: 100 }).errors.bmr === 'err_inbody_bmr' && C.validateInBody({ has: true, fat: 40, muscle: 35, bmr: 2100 }).ok);
t('payload: inbody is sent only when the person has it, with plain names', (() => { const a = C.buildPayload('plan', { ...full, inbody: { has: true, fat: 52, muscle: 38 } }, 'en'); return eq(a.inbody, { body_fat_percent: 52, skeletal_muscle_kg: 38 }) && !('inbody' in C.buildPayload('plan', { ...full, inbody: { has: false } }, 'en')) && !('inbody' in C.buildPayload('plan', full, 'en')); })());
t('parse: Gemini question with quick options (max 4, short)', (() => { const a = C.parsePlan('{"status":"ask","question":"Any health conditions?","options":["None","Diabetes","Blood pressure","Heart","Other"]}'); return a.status === 'ask' && a.options.length === 4 && a.options[0] === 'None'; })());
t('parse: question without options is still fine', C.parsePlan('{"status":"ask","question":"How many meals a day?"}').options.length === 0);
t('gemini may ask up to 5 questions; prompt covers health / allergies / meals / sleep and InBody', C.MAX_ASKS === 5 && /health conditions/.test(C.FORMAT_PLAN) && /allergies/.test(C.FORMAT_PLAN) && /sleep/.test(C.FORMAT_PLAN) && /inbody/.test(C.FORMAT_PLAN) && /nutrition/.test(C.FORMAT_PLAN));
t('i18n: InBody strings exist', ['inbody_title', 'inbody_yes', 'inbody_no', 'inbody_fat', 'inbody_muscle', 'inbody_bmr', 'err_inbody', 'err_inbody_one', 'err_inbody_fat', 'err_inbody_muscle', 'err_inbody_bmr', 'plan_nutrition'].every((k) => C.I18N.ar[k] && C.I18N.en[k]));
// Duration step + Gemini contract
t('order: «duration» appears only for cut / bulk', C.stepsFor({ goal: 'cut' }).includes('duration') && C.stepsFor({ goal: 'bulk' }).includes('duration') && !C.stepsFor({ goal: 'maintain' }).includes('duration') && !C.stepsFor({}).includes('duration'));
t('order: goal → duration → training for a cut; goal → training for maintain', C.nextStep('goal', { goal: 'cut' }) === 'duration' && C.nextStep('duration', { goal: 'cut' }) === 'training' && C.nextStep('goal', { goal: 'maintain' }) === 'training');
t('payload: goal_months is sent for cut / bulk only, and only when valid', C.buildPayload('plan', { ...full, goal: 'cut', months: 3 }, 'ar').goal_months === 3 && !('goal_months' in C.buildPayload('plan', { ...full, goal: 'maintain', months: 3 }, 'ar')) && !('goal_months' in C.buildPayload('plan', { ...full, goal: 'cut', months: 'x' }, 'ar')) && !('goal_months' in C.buildPayload('plan', { ...full, goal: 'cut' }, 'ar')));
t('gemini prompt: asks it to think (BMI / body composition, goal_months, outlook) — no fixed numbers', /dietitian/.test(C.FORMAT_PLAN) && /BMI/.test(C.FORMAT_PLAN) && /goal_months/.test(C.FORMAT_PLAN) && /outlook/.test(C.FORMAT_PLAN) && !/\d+%/.test(C.FORMAT_PLAN));
t('parse: outlook is kept (short)', C.parsePlan('{"status":"plan","calories":1600,"protein":140,"carbs":140,"fat":53,"training":"a","outlook":"about 6 kg in 3 months, you can edit later"}').outlook.length > 5);
t('parse: plan JSON (also inside a code fence)', C.parsePlan('```json\n{"status":"plan","calories":2200,"protein":160,"carbs":230,"fat":70,"training":"a b c"}\n```').calories === 2200);
t('parse: ask JSON', C.parsePlan('{"status":"ask","question":"متى تتمرن؟"}').status === 'ask');
t('parse: bad JSON → null', C.parsePlan('not json') === null && C.parseGoal('{"goal":"fly"}') === null && C.parseGoal('{"goal":"cut","reason":"r"}').goal === 'cut');
t('words: clamp to a limit', C.clampWords('a b c d e', 3) === 'a b c…' && C.clampWords('a b', 3) === 'a b');
t('goal config: ratios from grams, custom when manual', (() => { const x = C.toGoalConfig({ calories: 2000, protein: 150, carbs: 200, fat: 67, tdee: 2400 }, 'cut', true); return x.mode === 'custom' && x.targetCalories === 2000 && x.proteinRatio === 30 && x.carbsRatio === 40 && x.fatsRatio === 30 && x.tdeeBase === 2400; })());

// ---- both languages cover every string ----
const ak = Object.keys(C.I18N.ar).sort(), ek = Object.keys(C.I18N.en).sort();
t('i18n: Arabic and English have exactly the same keys', eq(ak, ek), ak.filter((k) => !ek.includes(k)).concat(ek.filter((k) => !ak.includes(k))).join(','));
t('i18n: no empty strings', ak.every((k) => C.I18N.ar[k].trim() && C.I18N.en[k].trim()));
t('i18n: placeholders match in both languages', ak.every((k) => eq((C.I18N.ar[k].match(/\{\w+\}/g) || []).sort(), (C.I18N.en[k].match(/\{\w+\}/g) || []).sort())));
t('i18n: every error key returned by the validators exists', ['err_age', 'err_sex', 'err_height', 'err_weight', 'err_gym', 'err_days', 'err_time', 'err_act', 'err_manual', 'err_name'].every((k) => C.I18N.ar[k] && C.I18N.en[k]));
t('i18n: English strings contain no Arabic letters (except the app name)', ek.every((k) => !/[؀-ۿ]/.test(C.I18N.en[k].replace(/سُعرة/g, ''))));
t('i18n: Arabic strings contain no Latin sentences (except names)', ak.every((k) => !/[A-Za-z]{4,}\s+[A-Za-z]{3,}/.test(C.I18N.ar[k].replace(/Google AI Studio|Mifflin–St Jeor|Gemini/g, ''))));
t('i18n: required Arabic texts', C.I18N.ar.signed_msg === 'أهلاً بك في سُعرة! انت مسجل دخولك بالفعل. تبغى تغيّر الإيميل، ولا تكمل؟' && C.I18N.ar.key_sub === 'مجاني من Google AI Studio، ويشغّل المدرب وخطتك.' && C.t('ar', 'name_saved', { name: 'عبدالله' }) === 'اسمك عبدالله، تبغى تغيّره؟');
t('welcome: one formal Arabic greeting', eq(C.GREETINGS, ['مرحباً بك في سُعرة']));
t('language default: Arabic phone → ar, anything else → en', C.defaultLang('ar-SA') === 'ar' && C.defaultLang('ar') === 'ar' && C.defaultLang('en-US') === 'en' && C.defaultLang('fr-FR') === 'en' && C.defaultLang('') === 'en');

console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
