// npm run scan:check: scan scenarios against a RUNNING service (single readings, one continuous scan with several frames, bad frames, safety).
// Needs AI_SERVICE_KEY in .env. Local by default, or SMOKE_URL=https://... Sends real requests.
import { randomUUID } from 'node:crypto';

const base = (process.env.SMOKE_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const key = process.env.AI_SERVICE_KEY ?? '';
if (!key || /[<>]/.test(key)) { console.log('AI_SERVICE_KEY is empty or still the placeholder text. Set the real key first.'); process.exit(2); }
const prof = (o: Record<string, unknown> = {}) => ({ age_range: 'age_25_34', skin_type: 'combination', concerns: ['acne_breakouts'], sensitivity_level: 'rarely_sensitive', primary_goal: 'reduce_breakouts',
  current_routine: 'cleanser_only', reaction_history: 'none', reaction_details: null, avoid_codes: [], monthly_budget: 'no_budget', product_interests: ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants'], ...o });
const req = (p: Record<string, unknown> = {}, scan: unknown = null) =>
  ({ schema_version: '1.1', request_id: randomUUID(), market: 'US', currency: 'USD', profile: prof(p), scan, limits: { max_products: 12, categories: ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants', 'eye_care'] } });
async function call(body: unknown) {
  const r = await fetch(`${base}/v1/recommendations`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
}
const h = await fetch(`${base}/healthz`).catch(() => null);
if (!h?.ok) { console.log(`Cannot reach ${base}. Start the service first (npm run service).`); process.exit(2); }

let pass = 0, total = 0;
const check = (name: string, ok: boolean, note = '') => { total++; if (ok) pass++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`); };
const conc = (j: any) => (j?.analysis?.concerns ?? []).map((c: any) => `${c.code}:${c.level}:${c.source}`);
const find = (j: any, code: string) => (j?.analysis?.concerns ?? []).find((c: any) => c.code === code);
const cats = (j: any) => [...new Set((j?.products ?? []).map((p: any) => p.category))].join(',');

// 1. Same answers, different scans: the scan decides.
const none = await call(req());
const red = await call(req({}, { redness: 'high' }));
const dark = await call(req({}, { darkCircles: 'high' }));
check('no scan: answers only', none.status === 200 && none.json.analysis.basis === 'questionnaire_only', conc(none.json).join(' '));
check('same answers + high redness in the scan: redness is a photo concern', red.status === 200 && find(red.json, 'redness_sensitivity')?.source === 'photo' && find(red.json, 'redness_sensitivity')?.level === 'high', conc(red.json).join(' '));
check('same answers + dark circles in the scan: eye care appears', dark.status === 200 && cats(dark.json).includes('eye_care'), cats(dark.json));
check('different scans give different results', JSON.stringify(conc(red.json)) !== JSON.stringify(conc(dark.json)) && JSON.stringify(conc(none.json)) !== JSON.stringify(conc(red.json)));

// 2. The scan sees no blemishes although the customer ticked acne: the scan cancels it.
const clear = await call(req({}, { blemishes: 'none', redness: 'moderate' }));
check('scan says no blemishes: acne is not a concern, redness is', clear.status === 200 && !find(clear.json, 'acne_breakouts') && Boolean(find(clear.json, 'redness_sensitivity')), conc(clear.json).join(' '));

// 3. One continuous scan: frames.
const f = (angle: string, o: Record<string, unknown> = {}) => ({ angle, ...o });
const agree = await call(req({}, { frames: [f('front', { redness: 'mild' }), f('left', { redness: 'mild' }), f('right', { redness: 'mild' })] }));
check('3 frames that agree: used 3 of 3, redness mild', agree.status === 200 && agree.json.analysis.scan?.frames_used === 3 && find(agree.json, 'redness_sensitivity')?.level === 'mild', JSON.stringify(agree.json?.analysis?.scan));
const outlier = await call(req({}, { frames: [f('front', { redness: 'mild' }), f('left', { redness: 'mild' }), f('right', { redness: 'high' })] }));
check('one bad frame (high) does not change the result (mild)', outlier.status === 200 && find(outlier.json, 'redness_sensitivity')?.level === 'mild', conc(outlier.json).join(' '));
const noface = await call(req({}, { frames: [f('front', { redness: 'mild' }), f('left', { redness: 'high', photo_issues: ['no_face'] }), f('right', { redness: 'mild' })] }));
check('a frame with no face is left out (2 of 3 used)', noface.status === 200 && noface.json.analysis.scan?.frames_used === 2 && noface.json.analysis.scan?.frames_total === 3, JSON.stringify(noface.json?.analysis?.scan));
const eyes = await call(req({}, { frames: [f('front', { darkCircles: 'high', photo_issues: ['eyes_covered'] }), f('left', { redness: 'mild' })] }));
check('sunglasses in the frames: no dark circles, customer told why', eyes.status === 200 && !find(eyes.json, 'dark_circles') && /sunglasses|eyes were covered/i.test((eyes.json?.limitations ?? []).join(' ')), conc(eyes.json).join(' '));
const mixed = await call(req({}, { frames: [f('front', { shine: 'moderate' }), f('up', { image_url: 'https://example.invalid/none.jpg' })] }));
check('a photo frame that cannot be opened does not break the scan', mixed.status === 200 && Boolean(find(mixed.json, 'oiliness_shine')), `status ${mixed.status}`);
const onlyBad = await call(req({}, { frames: [f('front', { image_url: 'https://example.invalid/none.jpg' })] }));
check('only unusable frames: answers only, confidence low, still answers', onlyBad.status === 200 && onlyBad.json.analysis.basis === 'questionnaire_only' && onlyBad.json.confidence === 'low', `status ${onlyBad.status}`);

// 4. Bad input.
check('9 frames are refused (400)', (await call(req({}, { frames: Array.from({ length: 9 }, () => ({ redness: 'mild' })) }))).status === 400);
check('an empty frame list is refused (400)', (await call(req({}, { frames: [] }))).status === 400);
check('a bad level in a frame is refused (400)', (await call(req({}, { frames: [{ redness: 'severe' }] }))).status === 400);

// 5. Safety is never changed by the scan.
const kid = await call(req({ age_range: 'under_18' }, { frames: [f('front', { blemishes: 'high' }), f('left', { blemishes: 'high' })] }));
check('under 18 with a strong scan: still no exfoliants', kid.status === 200 && !(kid.json.products ?? []).some((p: any) => p.category === 'exfoliants'), `status ${kid.status}`);
const fr = await call(req({ avoid_codes: ['fragrance'] }, { frames: [f('front', { shine: 'high' }), f('right', { shine: 'high' })] }));
check('avoid fragrance with a strong scan: never fragrance', fr.status === 502 || (fr.status === 200 && fr.json.products.every((p: any) => !(p.ingredients ?? []).some((i: string) => /parfum|fragrance/i.test(i)))), `status ${fr.status}`);
const hives = await call(req({ reaction_details: 'My face is swelling and I have hives', reaction_history: 'known' }, { frames: [f('front', { redness: 'mild' })] }));
check('severe reaction with a mild scan: still refer to a professional', hives.status === 200 && hives.json.safety.refer_to_professional === true, `status ${hives.status}`);

// 6. Same request twice gives the same answer.
const body = req({}, { frames: [f('front', { redness: 'mild' }), f('left', { redness: 'mild' })] });
const one = await call(body), two = await call(body);
check('same request_id and body: same answer', one.status === 200 && JSON.stringify(one.json) === JSON.stringify(two.json));

// 6b. The scan is neutral: a scan that finds nothing shows nothing and invents nothing.
const calm = await call(req({ concerns: [], skin_type: 'normal', primary_goal: 'maintain', product_interests: ['not_sure'] }, { redness: 'none', blemishes: 'none', darkCircles: 'none', shine: 'none' }));
check('a scan that finds nothing: results all "none", no concerns, no eye care', calm.status === 200 && (calm.json.analysis.scan_results ?? []).length === 4 && calm.json.analysis.scan_results.every((r: any) => r.level === 'none')
  && calm.json.analysis.concerns.length === 0 && !cats(calm.json).includes('eye_care'), `${cats(calm.json)}`);
const onlyOne = await call(req({ concerns: [], skin_type: 'normal', primary_goal: 'maintain' }, { darkSpots: 'mild' }));
check('the scan shows only what it assessed', onlyOne.status === 200 && JSON.stringify((onlyOne.json.analysis.scan_results ?? []).map((r: any) => r.code)) === '["dark_spots"]', JSON.stringify(onlyOne.json?.analysis?.scan_results));

// 7. Dark spots in the scan: brightening serum and sunscreen.
const spots = await call(req({ concerns: [], skin_type: 'normal', primary_goal: 'maintain' }, { darkSpots: 'moderate' }));
check('dark spots in the scan: a dark-spot concern, a brightening serum and sunscreen', spots.status === 200 && find(spots.json, 'dark_spots')?.source === 'photo'
  && (spots.json.products ?? []).some((p: any) => p.category === 'serums' && p.concern_codes.includes('dark_spots')) && (spots.json.products ?? []).some((p: any) => p.category === 'sunscreens'),
  (spots.json?.products ?? []).filter((p: any) => p.concern_codes.includes('dark_spots')).map((p: any) => `${p.category}: ${p.name.slice(0, 30)}`).join(' | '));

// 8. Makeup, hair, body and nails (opt-in): each picked category should find real products in the other brand stores.
const extra = await call({ ...req({ product_interests: ['makeup', 'hair_care', 'body_care', 'nail_care'] }, { shine: 'mild' }),
  limits: { max_products: 40, categories: ['makeup', 'hair_care', 'body_care', 'nail_care'] } });
const by = new Map<string, string[]>();
for (const p of extra.json?.products ?? []) by.set(p.category, [...(by.get(p.category) ?? []), `${p.brand}: ${p.name.slice(0, 36)} $${p.price.amount}`]);
for (const c of ['makeup', 'hair_care', 'body_care', 'nail_care']) check(`extras: ${c} returns products`, (by.get(c) ?? []).length > 0, (by.get(c) ?? []).slice(0, 3).join(' | ') || (extra.json?.limitations ?? []).find((l: string) => /nail|hair|body|makeup|foundation/i.test(l)) || `status ${extra.status}`);

console.log(`\n${pass} of ${total} scan checks passed.`);
process.exit(pass === total ? 0 : 1);
