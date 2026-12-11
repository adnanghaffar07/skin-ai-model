// wellness.suggestions: ideas that go BEYOND the concern notes: the customer's goal, everyday life (sleep, water, stress, diet, sun) and the season.
// The text model writes them fresh (see wellness-model.ts). This file holds the safe fallback lines and builds the final list:
// model items that passed the checks first, then fallback items for whatever is missing, so the field is always filled (4 items).
// Wording rule is the same as everywhere: cosmetic and hedged, never whitening, lightening, brightening, clearing, treating or a promised result.
import type { ConcernCode, ProductOut, SuggestionOut, SuggestionTopic } from './contract.ts';
import { CAT_RANK, pick } from './wellness.ts';

export type GoalKind = 'breakouts' | 'hydration' | 'dark_spots' | 'fine_lines' | 'maintain' | 'healthy_routine';
export interface SuggestCtx { goal: GoalKind | null; goalConcern: ConcernCode | null; age: string; skin_type: string | null; season: string | null }
export interface Line { title: string; text: string }

type SpecificGoal = 'breakouts' | 'hydration' | 'dark_spots' | 'fine_lines';
export const GOAL_POOL: Record<SpecificGoal, readonly Line[]> = {
  breakouts: [
    { title: 'For balanced-looking skin', text: 'Washing gently twice a day and keeping your hands off your face can help support calmer, more balanced-looking skin.' },
    { title: 'Keeping skin feeling balanced', text: 'A simple routine with light textures can help your skin feel comfortable and look settled.' },
    { title: 'Everyday habits for calmer-looking skin', text: 'Changing your pillowcase often and cleaning your phone screen can help support calmer-looking skin.' },
  ],
  hydration: [
    { title: 'For comfortably hydrated skin', text: 'Applying moisturizer to slightly damp skin can help support hydration and keep it feeling soft.' },
    { title: 'Keeping hydration steady', text: 'Sipping water through the day and using a gentle moisturizer morning and night can help your skin feel comfortable.' },
    { title: 'For a supple feel', text: 'Layering a light hydrating product under your moisturizer can help support a soft, supple feel.' },
  ],
  dark_spots: [
    { title: 'For a more even-looking tone', text: 'Daily sunscreen is the habit that matters most; with steady use it can help support a more even-looking tone.' },
    { title: 'Supporting an even-looking tone', text: 'Shade, a hat and sunscreen every morning can help your skin keep a more even look over time.' },
    { title: 'Patience for an even-looking tone', text: 'Consistent daily care and sun protection can help support the look of an even tone over several weeks.' },
  ],
  fine_lines: [
    { title: 'For smoother-looking skin', text: 'Steady hydration and daily sunscreen can help support the look of smoother skin over time.' },
    { title: 'Looking after skin for the long term', text: 'Sunglasses, shade and a good moisturizer can help support smoother-looking, comfortable skin.' },
    { title: 'Supporting a smoother look', text: 'Regular sleep and gentle, consistent care can help skin look more rested and smooth.' },
  ],
};

const SEASON_POOL: Record<string, readonly Line[]> = {
  winter: [
    { title: 'For cold, dry air', text: 'Cold wind and heated rooms can pull moisture from skin, so a richer moisturizer and a humidifier can help it feel comfortable.' },
    { title: 'Winter skin care', text: 'Lukewarm showers and moisturizer right after washing can help your skin hold on to moisture in cold weather.' },
    { title: 'Looking after skin in the cold', text: 'Keep using sunscreen outdoors; winter sun still reaches your skin, and daily protection can help.' },
  ],
  summer: [
    { title: 'For hot, sunny days', text: 'Lightweight layers and reapplying sunscreen every two hours outdoors can help your skin feel fresh and comfortable.' },
    { title: 'Summer sun habits', text: 'Seeking shade at midday and drinking water through the day can help your skin feel comfortable in the heat.' },
    { title: 'Staying fresh in warm weather', text: 'A light, oil-free moisturizer and gentle cleansing after sweating can help skin feel fresh.' },
  ],
  spring: [
    { title: 'For changing weather', text: 'Weather swings can leave skin feeling unpredictable, so keeping your routine gentle and steady can help it adjust.' },
    { title: 'The sun is getting stronger', text: 'As the days get longer, daily sunscreen can help protect your skin while UV levels rise.' },
    { title: 'Easing into the new season', text: 'Moving to lighter textures gradually as it warms up can help your skin feel comfortable.' },
  ],
  autumn: [
    { title: 'For the season change', text: 'Cooler, drier air arrives in autumn, and a slightly richer moisturizer can help your skin stay comfortable.' },
    { title: 'Autumn skin care', text: 'After summer sun, gentle care and daily sunscreen can help support your skin as the weather cools.' },
    { title: 'Settling into cooler days', text: 'Sipping water and moisturizing after washing can help your skin feel comfortable as the air cools.' },
  ],
};

const LIFE_POOL: Record<'sleep' | 'hydration' | 'stress' | 'diet' | 'sun' | 'lifestyle', readonly Line[]> = {
  sleep: [
    { title: 'Sleep and your skin', text: 'Regular, restful sleep can help your skin look and feel more rested.' },
    { title: 'A steady bedtime', text: 'Going to bed at about the same time each night can help support how rested your skin looks.' },
    { title: 'Resting well', text: 'A cool, dark room can help you sleep better, which can support how your skin looks.' },
  ],
  hydration: [
    { title: 'Water through the day', text: 'Keeping a water bottle nearby can help you drink enough, which supports how comfortable your skin feels.' },
    { title: 'Hydrating from within', text: 'Sipping water regularly can help your skin feel comfortable and your body feel refreshed.' },
    { title: 'Little and often', text: 'Small sips through the day can help you stay hydrated and support skin comfort.' },
  ],
  stress: [
    { title: 'Making time to unwind', text: 'Short breaks, a walk or slow breathing can help you manage stress, which can support how your skin feels.' },
    { title: 'A calm skin routine', text: 'Turning your routine into a calm five-minute ritual can help you relax at the end of the day.' },
    { title: 'A calmer evening', text: 'Switching screens off before bed can help you relax and sleep better.' },
  ],
  diet: [
    { title: 'Eating for your skin', text: 'A balanced diet with plenty of fruit, vegetables and water can help support how your skin feels.' },
    { title: 'Colorful plates', text: 'Adding colorful vegetables and healthy fats like nuts or olive oil can help support overall wellness, including your skin.' },
    { title: 'Everyday balance', text: 'Regular meals with whole foods can help support your overall wellness, including your skin.' },
  ],
  sun: [
    { title: 'Daily sun habits', text: 'Sunscreen every morning, sunglasses and shade at midday can help protect your skin.' },
    { title: 'A sun-smart routine', text: 'Reapplying sunscreen every two hours outdoors can help keep your skin protected.' },
    { title: 'Hat and shade', text: 'A wide-brimmed hat can help protect your face when you are outdoors for long.' },
  ],
  lifestyle: [
    { title: 'Small habits that help', text: 'Cleaning your phone and changing your pillowcase often can help your routine work well.' },
    { title: 'Gentle everyday habits', text: 'Patting your face dry instead of rubbing can help your skin feel comfortable.' },
  ],
};

/** Which everyday topics to offer first: by age range, and by skin type (dry skin hears about water first). */
export function lifestyleOrder(age: string, skin: string | null): SuggestionTopic[] {
  const young = age === 'under_18' || age === '18_24';
  const mid = age === '25_34' || age === '35_44';
  const base: SuggestionTopic[] = young ? ['sleep', 'diet', 'stress', 'hydration', 'sun'] : mid ? ['stress', 'sleep', 'sun', 'hydration', 'diet'] : ['sun', 'hydration', 'sleep', 'diet', 'stress'];
  return skin === 'dry' ? ['hydration', ...base.filter((t) => t !== 'hydration')] : base;
}

/** Up to 3 picked products that fit the idea. Cosmetic basics only; no link when nothing fits. */
function link(topic: SuggestionTopic, ctx: SuggestCtx, products: ProductOut[]): string[] {
  let match: (p: ProductOut) => boolean = () => false;
  if (topic === 'goal') match = (p) => Boolean(ctx.goalConcern && p.concern_codes.includes(ctx.goalConcern));
  else if (topic === 'sun') match = (p) => p.category === 'sunscreens';
  else if (topic === 'hydration') match = (p) => p.category === 'moisturizers';
  else if (topic === 'season') match = (p) => (ctx.season === 'winter' || ctx.season === 'autumn' ? p.category === 'moisturizers' : ctx.season === 'summer' ? p.category === 'sunscreens' : false);
  return products.filter(match).sort((a, b) => (CAT_RANK[a.category] ?? 5) - (CAT_RANK[b.category] ?? 5)).map((p) => p.external_id).slice(0, 3);
}

const RANK_TOPIC = (t: SuggestionTopic) => (t === 'goal' ? 0 : t === 'season' ? 1 : 2);

/** 4 suggestions (3 at the very least). Model-written items (already checked) come first; the goal and the season are always covered; the rest is filled from the safe pools. */
export function buildSuggestions(ctx: SuggestCtx, products: ProductOut[], seed: string, ai: { topic: SuggestionTopic; title: string; text: string }[] = []): SuggestionOut[] {
  const items: { topic: SuggestionTopic; title: string; text: string }[] = [];
  const have = new Set<SuggestionTopic>();
  const add = (topic: SuggestionTopic, l: Line) => { items.push({ topic, ...l }); have.add(topic); };
  for (const a of ai) if (!have.has(a.topic)) add(a.topic, a);
  const specific = ctx.goal && ctx.goal in GOAL_POOL ? (ctx.goal as SpecificGoal) : null;
  if (specific && !have.has('goal')) add('goal', pick(GOAL_POOL[specific], seed, `sg:${specific}`));
  if (!have.has('season')) add('season', pick(SEASON_POOL[ctx.season ?? 'spring'] ?? SEASON_POOL.spring!, seed, `ss:${ctx.season}`));
  for (const t of lifestyleOrder(ctx.age, ctx.skin_type)) {
    if (items.length >= 4) break;
    if (!have.has(t)) add(t, pick(LIFE_POOL[t as keyof typeof LIFE_POOL] ?? LIFE_POOL.lifestyle, seed, `sl:${t}`));
  }
  return items
    .map((x, i) => ({ x, i }))
    .sort((a, b) => RANK_TOPIC(a.x.topic) - RANK_TOPIC(b.x.topic) || a.i - b.i)
    .slice(0, 4)
    .map(({ x }) => ({ topic: x.topic, title: x.title, text: x.text, product_external_ids: link(x.topic, ctx, products) }));
}

export const SUGGESTION_POOLS = { GOAL_POOL, SEASON_POOL, LIFE_POOL };
