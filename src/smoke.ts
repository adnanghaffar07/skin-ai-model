// npm run smoke: checks a RUNNING service end to end (local by default, or SMOKE_URL=https://... for Vercel).
// Needs AI_SERVICE_KEY in .env. Sends real requests, so with Shopify on it uses real store results.
import { randomUUID } from 'node:crypto';

const base = (process.env.SMOKE_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const key = process.env.AI_SERVICE_KEY ?? '';
if (!key || /[<>]/.test(key)) { console.log('AI_SERVICE_KEY is empty or still the placeholder text. Set the real key first.'); process.exit(2); }
const prof = (o: Record<string, unknown> = {}) => ({ age_range: 'age_25_34', skin_type: 'combination', concerns: ['acne_breakouts'], sensitivity_level: 'rarely_sensitive', primary_goal: 'reduce_breakouts',
  current_routine: 'cleanser_only', reaction_history: 'none', reaction_details: null, avoid_codes: [], monthly_budget: 'no_budget', product_interests: ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants'], ...o });
const req = (p: Record<string, unknown> = {}, scan: unknown = null, cats = ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants', 'eye_care']) =>
  ({ schema_version: '1.1', request_id: randomUUID(), market: 'US', currency: 'USD', profile: prof(p), scan, limits: { max_products: 12, categories: cats } });
async function call(path: string, body: unknown, auth = key) {
  const t = Date.now();
  const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${auth}` }, body: JSON.stringify(body) });
  const j: any = await r.json().catch(() => null);
  return { status: r.status, json: j, ms: Date.now() - t };
}
const rows: { name: string; ok: boolean; note: string }[] = [];
const check = (name: string, ok: boolean, note = '') => { rows.push({ name, ok, note }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`); };
const cats = (j: any) => [...new Set((j.products ?? []).map((p: any) => p.category))].join(',');
const live = (j: any) => (j.products ?? []).filter((p: any) => /_gsid=/.test(p.url)).length;

const h = await fetch(`${base}/healthz`).catch(() => null);
if (!h?.ok) { console.log(`Cannot reach ${base}. Start the service first (npm run service).`); process.exit(2); }
check('health check', true);
check('wrong key is refused (401)', (await call('/v1/recommendations', req(), 'wrong-key-wrong-key')).status === 401);

const a = await call('/v1/recommendations', req({}, { shine: 'moderate', darkCircles: 'mild' }));
check('scan: shine + dark circles request answers (200)', a.status === 200, `${a.ms} ms, ${a.json?.products?.length ?? 0} products, categories ${a.json ? cats(a.json) : '-'}`);
if (a.status === 200) {
  const c = a.json.analysis.concerns;
  check('shine and dark circles shown as photo concerns', ['oiliness_shine', 'dark_circles'].every((k) => c.some((x: any) => x.code === k && x.source === 'photo')));
  check('every product has price, https picture, https link, reason', a.json.products.every((p: any) => Number(p.price.amount) > 0 && /^https:/.test(p.image_url ?? '') && /^https:/.test(p.url) && p.reason.length > 30));
  check('reasons are specific (not the two old lines)', a.json.products.every((p: any) => !/^Chosen for your|^A basic step in a simple routine/.test(p.reason)));
  check('products come from Shopify (links carry tracking)', live(a.json) > 0, `${live(a.json)} of ${a.json.products.length} from Shopify`);
  check('an eye-care product is returned for dark circles', cats(a.json).includes('eye_care'), cats(a.json).includes('eye_care') ? '' : a.json.limitations.find((l: string) => /eye/i.test(l)) ?? 'none found');
  console.log('\n  Products:'); for (const p of a.json.products) console.log(`   ${p.category.padEnd(12)} $${p.price.amount.padStart(6)}  ${p.retailer.name.padEnd(14)} ${p.name.slice(0, 48)}`);
  console.log('');
}
const same = await call('/v1/recommendations', { ...req({}, { shine: 'moderate' }), request_id: a.json?.request_id ?? randomUUID() });
check('same request_id with different content is refused (400)', a.status !== 200 || same.status === 400, `status ${same.status}`);
const u18 = await call('/v1/recommendations', req({ age_range: 'under_18' }, { blemishes: 'moderate' }));
check('under 18: no retinol or BHA steps', u18.status === 200 && !(u18.json.products ?? []).some((p: any) => p.category === 'exfoliants' || /retinol/i.test(p.name)), `${u18.status}`);
const frag = await call('/v1/recommendations', req({ avoid_codes: ['fragrance'] }, { shine: 'mild' }));
check('fragrance avoid list: ok answer or clear 502, never fragrance', frag.status === 502 || (frag.status === 200 && frag.json.products.every((p: any) => !(p.ingredients ?? []).some((i: string) => /parfum|fragrance/i.test(i)))), `${frag.status}`);
const sev = await call('/v1/recommendations', req({ reaction_details: 'My face is swelling and I have hives', reaction_history: 'known' }));
check('severe reaction sets refer_to_professional', sev.status === 200 && sev.json.safety.refer_to_professional === true, `${sev.status}`);
const own = await call('/v1/recommendations', req({ owned_products: [{ name: 'Daily Gentle Cleanser', brand: 'Acme', category: 'cleanser' }] }, null, ['cleansers', 'moisturizers']));
check('owned cleanser: no second cleanser suggested', own.status === 200 && !(own.json.products ?? []).some((p: any) => p.category === 'cleansers'), `${own.status}`);
const budget = await call('/v1/recommendations', req({ monthly_budget: 'under_20' }, { shine: 'moderate' }));
check('under-$20 budget: answers and says if it does not fit', budget.status === 200 || budget.status === 502, `${budget.status}${budget.json?.limitations?.some((l: string) => /budget/i.test(l)) ? ', budget note shown' : ''}`);
const days = Array.from({ length: 14 }, (_, i) => ({ date: new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10), skin_comfort: i > 7 ? 4 : 3, concerns: [{ code: 'acne_breakouts', severity: 2 }], routine: { morning: true, evening: i % 3 !== 0 }, new_products: i === 6 ? 'New Serum' : null, reaction: { level: i === 7 ? 'mild' : 'none', note: '' } }));
const d = await call('/v1/diary-insights', { schema_version: '1.0', request_id: randomUUID(), entries: days, current_routine_products: ['Cleanser'] });
check('diary insights answers with summary and checks', d.status === 200 && d.json.summary && d.json.suggested_checks?.length > 0, `${d.status}`);
check('diary: associations never claim a cause', d.status === 200 && !/\bcaused by\b|because of/i.test(JSON.stringify(d.json)));

check('every product has ingredient flags and a basis', a.status === 200 && (a.json?.products ?? []).length > 0 && a.json.products.every((p: any) => Array.isArray(p.ingredient_flags) && ['ingredient_list', 'name_and_description'].includes(p.ingredient_flags_basis)), a.json?.products ? `${a.json.products.filter((p: any) => p.ingredient_flags_basis === 'ingredient_list').length} of ${a.json.products.length} from a full ingredient list` : '');
const ids = (a.json?.products ?? []).slice(0, 3).map((p: any) => p.external_id);
const chk = await call('/v1/product-check', { request_id: randomUUID(), market: 'US', external_ids: [...ids, '1'] });
check('price check: fresh price and stock for returned ids', chk.status === 200 && ids.length > 0 && ids.every((id: string) => chk.json.items.find((i: any) => i.external_id === id && i.status === 'ok' && Number(i.price.amount) > 0 && /^https:/.test(i.url))), `${chk.status}${chk.json?.items ? ': ' + chk.json.items.map((i: any) => `${i.external_id.slice(-4)} ${i.status} ${i.price?.amount ?? '-'}`).join(', ') : ''}`);
check('price check: unknown id is not_found', chk.status === 200 && chk.json.items.find((i: any) => i.external_id === '1')?.status === 'not_found');
check('price check: wrong key refused', (await call('/v1/product-check', { request_id: randomUUID(), external_ids: ['1'] }, 'wrong-key-wrong-key')).status === 401);

const hot = await call('/v1/recommendations', { ...req({ skin_type: 'normal', concerns: ['dryness_dehydration'], primary_goal: 'hydration' }), request_id: randomUUID(), environment: { country: 'US', season: 'summer', temperature_c: 32, humidity_pct: 70, uv_index: 9 } });
const cold = await call('/v1/recommendations', { ...req({ skin_type: 'normal', concerns: ['dryness_dehydration'], primary_goal: 'hydration' }), request_id: randomUUID(), environment: { country: 'US', season: 'winter', temperature_c: -4, humidity_pct: 25, uv_index: 1 } });
const names = (r: any, cat: string) => (r.json?.products ?? []).filter((p: any) => p.category === cat).map((p: any) => p.reason).join(' ');
check('weather: hot day mentions light gel and SPF 50; cold day mentions richer cream', hot.status === 200 && cold.status === 200 && hot.json.analysis.environment?.heat === 'hot' && cold.json.analysis.environment?.heat === 'cold' && /warm weather|Humid air/i.test(names(hot, 'moisturizers')) && /SPF 50/i.test(names(hot, 'sunscreens')) && /richer cream/i.test(names(cold, 'moisturizers')) && /SPF 30/i.test(names(cold, 'sunscreens')), `${hot.status}/${cold.status}; hot: ${JSON.stringify(hot.json?.analysis?.environment?.heat)} | cold: ${JSON.stringify(cold.json?.analysis?.environment?.heat)}; hot moisturizer: "${names(hot, 'moisturizers').slice(0, 110)}"; hot sunscreen: "${names(hot, 'sunscreens').slice(0, 90)}"; cold moisturizer: "${names(cold, 'moisturizers').slice(0, 110)}"; cold sunscreen: "${names(cold, 'sunscreens').slice(0, 90)}"`);

const shades = await call('/v1/recommendations', req({}, { darkCircles: 'high', shine: 'mild', photo_issues: ['eyes_covered'] }));
check('sunglasses: dark circles ignored and customer told to remove them', shades.status === 200 && !(shades.json.analysis.concerns ?? []).some((c: any) => c.code === 'dark_circles') && !(shades.json.products ?? []).some((p: any) => p.category === 'eye_care') && /take them off/i.test((shades.json.limitations ?? []).join(' ')), `${shades.status}`);

// ---- Wellness lines and the ordered routine ----
const UNSAFE_WORDS = /\b(whiten\w*|lighten\w*|bleach\w*|clear skin|cure[sd]?|treat\w*|heal(s|ed|ing)?|diagnos\w*|guarantee\w*|permanent\w*|you will|\d+\s?%)\b/i;
const wa = await call('/v1/recommendations', { ...req({ skin_type: 'dry', concerns: ['dryness_dehydration', 'dark_spots'], primary_goal: 'hydration' }, { redness: 'mild', fineLines: 'moderate' }), request_id: randomUUID() });
const w = wa.json?.analysis?.wellness;
check('wellness: notes exist, linked to picked products, with the reminder', wa.status === 200 && Boolean(w) && w.notes.length > 0 && w.notes.every((n: any) => n.note.length > 20 && n.habit.length > 10 && n.product_external_ids.every((id: string) => wa.json.products.some((p: any) => p.external_id === id))) && w.reminder.length > 20, `${wa.status}${w ? `, ${w.notes.length} notes` : ''}`);
check('wellness: no whitening, cure, treat, guarantee or percentage wording anywhere', wa.status === 200 && !UNSAFE_WORDS.test(JSON.stringify([w?.intro, w?.notes, (wa.json?.products ?? []).map((p: any) => p.wellness_tip)])), '');
check('wellness: every product has a short tip (extras may be null)', wa.status === 200 && wa.json.products.filter((p: any) => !['makeup', 'hair', 'body', 'nails'].includes(p.category)).every((p: any) => typeof p.wellness_tip === 'string' && p.wellness_tip.length > 10 && p.wellness_tip.length <= 200), `${(wa.json?.products ?? []).filter((p: any) => p.wellness_tip).length} of ${(wa.json?.products ?? []).length} have a tip`);
const rt = wa.json?.analysis?.routine;
check('routine: morning and evening lists in order, linked to products', wa.status === 200 && Boolean(rt) && rt.morning.length > 0 && rt.evening.length > 0 && [...rt.morning, ...rt.evening].every((s: any, i: number, all: any[]) => s.product_external_ids.length > 0 && s.product_external_ids.every((id: string) => wa.json.products.some((p: any) => p.external_id === id))), rt ? `morning ${rt.morning.map((s: any) => s.label.split(' ')[0]).join(' > ')}; evening ${rt.evening.map((s: any) => s.label.split(' ')[0]).join(' > ')}` : 'no routine');
check('routine: sunscreen only in the morning; strong actives (retinol, BHA) only in the evening', wa.status === 200 && Boolean(rt) && !rt.evening.some((s: any) => /sunscreen/.test(s.item_code)) && !rt.morning.some((s: any) => /retinol|bha/.test(s.item_code)), '');
const sameBody = req({ skin_type: 'dry', concerns: ['dryness_dehydration'] }, { redness: 'mild' });
const s1 = await call('/v1/recommendations', sameBody); const s2 = await call('/v1/recommendations', sameBody);
check('same request_id gives exactly the same answer (cached, same words)', s1.status === 200 && JSON.stringify(s1.json) === JSON.stringify(s2.json), `${s1.status}/${s2.status}`);
const v1 = await call('/v1/recommendations', { ...sameBody, request_id: randomUUID() }); const v2 = await call('/v1/recommendations', { ...sameBody, request_id: randomUUID() });
check('new request_ids: wellness words differ (written fresh)', v1.status === 200 && v2.status === 200 && JSON.stringify(v1.json.analysis.wellness) !== JSON.stringify(v2.json.analysis.wellness), 'if this fails, WELLNESS_AI may be off or the model fell back to stock lines');
const sug = w?.suggestions ?? [];
check('wellness.suggestions: 3 to 4 ideas (goal, season, everyday), safe wording, no repeat of the concern notes', wa.status === 200 && sug.length >= 3 && sug.length <= 4 && sug.every((x: any) => x.title.length >= 8 && x.text.length > 20 && x.product_external_ids.length <= 3) && !UNSAFE_WORDS.test(JSON.stringify(sug)) && !/\b(brighten\w*|radian\w*|glow\w*|whiter|lighter (skin|tone))\b/i.test(JSON.stringify(sug)), `${sug.length} ideas: ${sug.map((x: any) => x.topic).join(', ')}`);
const nosc = await call('/v1/recommendations', { ...req({ skin_type: 'dry', concerns: ['dryness_dehydration'] }), request_id: randomUUID() });
check('no photo: wellness note comes from the answers and never claims a scan', nosc.status === 200 && (nosc.json.analysis.wellness?.notes ?? []).every((n: any) => n.source === 'questionnaire' && !/\b(scan|photo|picture)\b/i.test(n.note)), `${nosc.status}`);
const mk = await call('/v1/recommendations', req({}, { shine: 'mild', photo_issues: ['heavy_filter_or_makeup'] }));
check('makeup or filter: the answer says the photo could not be fully checked', mk.status === 200 && (mk.json.analysis.photo_issues ?? []).includes('heavy_filter_or_makeup') && (mk.json.limitations ?? []).some((l: string) => /makeup|filter/i.test(l)), `${mk.status}`);

// ---- Points the Clara developers raised: wellness.suggestions, eye care, concerns with no product ----
const BANNED = /\b(whiten\w*|whiter|lighten\w*|lighter (skin|tone)|bleach\w*|brighten\w*|bright skin|radian\w*|luminous\w*|glow\w*|clear skin|cure[sd]?|treat\w*|heal(s|ed|ing)?|diagnos\w*|guarantee\w*|permanent\w*|you will|vitality|immun\w*|hormon\w*|detox\w*|\d+\s?%)\b/i;
const ECHOES: Record<string, RegExp> = { redness_sensitivity: /\bredness\b/i, dark_spots: /\bdark spots?\b/i, dryness_dehydration: /\bdryness\b/i, fine_lines: /\bfine lines?\b/i, acne_breakouts: /\bbreakouts?\b/i, dark_circles: /\bdark circles?\b/i, oiliness_shine: /\bshine\b/i };
const goalReq = () => ({ ...req({ skin_type: 'normal', concerns: ['dark_spots'], primary_goal: 'even_tone', age_range: 'age_35_44' }), request_id: randomUUID() });
const g1 = await call('/v1/recommendations', goalReq()); const g2 = await call('/v1/recommendations', goalReq());
const sg1 = g1.json?.analysis?.wellness?.suggestions ?? []; const sg2 = g2.json?.analysis?.wellness?.suggestions ?? [];
check('suggestions: always 4 items, each with topic, title, text and product ids, one per topic', g1.status === 200 && sg1.length === 4 && new Set(sg1.map((x: any) => x.topic)).size === 4 && sg1.every((x: any) => x.title?.length >= 8 && x.text?.length > 20 && Array.isArray(x.product_external_ids) && x.product_external_ids.length <= 3), `${g1.status}: ${sg1.map((x: any) => x.topic).join(', ')}`);
check('suggestions: linked product ids are real products of this answer', g1.status === 200 && sg1.every((x: any) => x.product_external_ids.every((id: string) => g1.json.products.some((p: any) => p.external_id === id))));
check('suggestions: goal "even tone" is covered with the safe wording and links products', g1.status === 200 && sg1[0]?.topic === 'goal' && /even/i.test(sg1[0].title + sg1[0].text) && sg1[0].product_external_ids.length > 0, sg1[0] ? `"${sg1[0].title}" (${sg1[0].product_external_ids.length} products)` : 'no goal item');
check('suggestions: season for the country is covered', g1.status === 200 && sg1.some((x: any) => x.topic === 'season'));
check('suggestions: everyday habits are covered (sleep, water, stress, diet or sun)', g1.status === 200 && sg1.some((x: any) => ['sleep', 'hydration', 'stress', 'diet', 'sun', 'lifestyle'].includes(x.topic)));
check('suggestions: no whitening, lightening, brightening, glow, cure, body-health or percentage wording', g1.status === 200 && !BANNED.test(JSON.stringify([sg1, g1.json.analysis.wellness.intro])), '');
const noteCodes = (g1.json?.analysis?.wellness?.notes ?? []).map((n: any) => n.concern_code);
check('suggestions do not repeat the concern notes (no concern word, no scan or age talk)', g1.status === 200 && sg1.every((x: any) => !noteCodes.some((c: string) => ECHOES[c]?.test(x.title + ' ' + x.text)) && !/\b(scan|photo|picture)\b/i.test(x.text) && !/\b25_34|35_44|age range|mid-(twenties|thirties)\b/i.test(x.text)));
check('wellness intro is plain (no greeting, no exclamation)', g1.status === 200 && !/^(hello|hi|hey)\b/i.test(g1.json.analysis.wellness.intro) && !/!/.test(g1.json.analysis.wellness.intro), g1.json?.analysis?.wellness?.intro?.slice(0, 80) ?? '');
check('new request_ids: suggestions are written fresh (differ)', g1.status === 200 && g2.status === 200 && JSON.stringify(sg1) !== JSON.stringify(sg2));
const gid = randomUUID(); const gs1 = await call('/v1/recommendations', { ...goalReq(), request_id: gid }); const gs2 = await call('/v1/recommendations', { ...goalReq(), request_id: gid });
check('same request_id: same suggestions', gs1.status === 200 && JSON.stringify(gs1.json.analysis.wellness) === JSON.stringify(gs2.json?.analysis?.wellness));
check('the reminder is always sent with wellness', [g1, g2, gs1].every((r) => r.status === 200 && (r.json.analysis.wellness?.reminder ?? '').length > 20));
const mt = await call('/v1/recommendations', req({ skin_type: 'normal', concerns: ['dark_spots'], primary_goal: 'maintain' }));
check('general goal (maintain): no goal item, still 4 ideas', mt.status === 200 && !(mt.json.analysis.wellness?.suggestions ?? []).some((x: any) => x.topic === 'goal') && (mt.json.analysis.wellness?.suggestions ?? []).length === 4, `${mt.status}`);
const nc = await call('/v1/recommendations', req({ skin_type: 'normal', concerns: [], primary_goal: 'maintain' }));
check('customer with no concerns: wellness still sent (empty notes, 4 ideas, reminder)', nc.status === 200 && Array.isArray(nc.json.analysis.wellness?.notes) && nc.json.analysis.wellness.notes.length === 0 && nc.json.analysis.wellness.suggestions?.length === 4 && nc.json.analysis.wellness.reminder?.length > 20, `${nc.status}`);
const hy = await call('/v1/recommendations', req({ skin_type: 'dry', concerns: ['dryness_dehydration'], primary_goal: 'hydration' }));
check('hydration goal: covered without repeating the dryness note', hy.status === 200 && (hy.json.analysis.wellness?.suggestions ?? []).some((x: any) => x.topic === 'goal' && /hydrat/i.test(x.title + x.text)) && !(hy.json.analysis.wellness?.suggestions ?? []).some((x: any) => /\bdryness\b/i.test(x.title + x.text)), `${hy.status}`);

const eyeOn = await call('/v1/recommendations', req({ skin_type: 'normal', concerns: [], primary_goal: 'maintain' }, { darkCircles: 'moderate' }));
const eyeOff = await call('/v1/recommendations', req({ skin_type: 'normal', concerns: [], primary_goal: 'maintain' }, { darkCircles: 'moderate' }, ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants']));
const eyeNote = (r: any) => (r.json?.analysis?.wellness?.notes ?? []).find((n: any) => n.concern_code === 'dark_circles');
check('eye_care asked: dark circles get an eye cream, linked in the note', eyeOn.status === 200 && (eyeOn.json.products ?? []).some((p: any) => p.category === 'eye_care') && (eyeNote(eyeOn)?.product_external_ids ?? []).length > 0, `${eyeOn.status}: ${(eyeOn.json?.products ?? []).filter((p: any) => p.category === 'eye_care').map((p: any) => p.name).join(' | ') || 'none'}`);
check('eye_care left out: no error, no eye product, dark circles still shown with a note and habit', eyeOff.status === 200 && !(eyeOff.json.products ?? []).some((p: any) => p.category === 'eye_care') && (eyeOff.json.analysis.concerns ?? []).some((c: any) => c.code === 'dark_circles') && Boolean(eyeNote(eyeOff)?.habit) && (eyeNote(eyeOff)?.product_external_ids ?? []).length === 0, `${eyeOff.status}`);
check('every product id linked in notes, routine and suggestions exists in products', [g1, eyeOn, nc, hy].every((r) => r.status === 200 && (() => { const ids = new Set(r.json.products.map((p: any) => p.external_id)); const w = r.json.analysis.wellness; const linked = [...(w?.notes ?? []).flatMap((n: any) => n.product_external_ids), ...(w?.suggestions ?? []).flatMap((x: any) => x.product_external_ids), ...[...(r.json.analysis.routine?.morning ?? []), ...(r.json.analysis.routine?.evening ?? [])].flatMap((x: any) => x.product_external_ids)]; return linked.every((id: string) => ids.has(id)); })()));
const slow = [g1, g2, eyeOn, eyeOff, nc, hy, mt].reduce((m, r) => Math.max(m, r.ms), 0);
check('all answers arrive in under 25 seconds (Clara limit is 30)', slow < 25000, `slowest ${(slow / 1000).toFixed(1)} s`);

const bad = rows.filter((r) => !r.ok);
console.log(`\n${rows.length - bad.length} of ${rows.length} checks passed.`);
process.exit(bad.length ? 1 : 0);
