// Regenerates the diary sample files: node docs/examples/gen-diary.ts
import { writeFileSync } from 'node:fs';
import { buildDiaryInsights, parseDiary } from '../../src/service/diary.ts';
const day = (i: number) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10);
const entries = Array.from({ length: 10 }, (_, i) => ({
  date: day(i), skin_comfort: i < 5 ? 3 : 4, concerns: i === 3 ? [{ code: 'redness_sensitivity', severity: 2 }] : [{ code: 'dryness_dehydration', severity: 1 }],
  routine: { morning: true, evening: i !== 2 }, new_products: i === 4 ? 'Glow Serum' : null,
  reaction: i === 5 ? { level: 'mild', note: 'a bit red' } : { level: 'none', note: '' },
}));
const request = { schema_version: '1.0', request_id: '3f2b8c1e-5d4a-4e7b-9c10-2a6d8e0f1b23', entries, current_routine_products: ['Gentle Cleanser', 'Barrier Moisturizer', 'SPF 30 Sunscreen'] };
writeFileSync(new URL('diary.request.json', import.meta.url), JSON.stringify(request, null, 2) + '\n');
writeFileSync(new URL('diary.response.json', import.meta.url), JSON.stringify(buildDiaryInsights(parseDiary(request), 'clara-ai/sample'), null, 2) + '\n');
