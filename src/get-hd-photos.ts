// Downloads sharp, high-resolution test faces (FFHQ 512 px, free, no key) into test-photos-hd/.
// FairFace photos (test-photos/) are only 224 px, which is too small to judge blackheads, pores and fine lines. These are sharper.
// Usage: npm run photos:hd -- [how many, default 30]
// TESTING ONLY. FFHQ images are CC BY-NC-SA licensed: do not use them in the app and do not commit them (test-photos-hd/ is in .gitignore).
import { mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs';

const count = Math.max(1, Math.min(100, Number(process.argv[2] ?? 30)));
const DATASET = process.env.HD_DATASET ?? 'Ryan-sjtu/ffhq512-caption';
const DIR = 'test-photos-hd';
const API = 'https://datasets-server.huggingface.co';
const POOL = 2000; // only the first rows are always available from the free viewer, so we pick from those
mkdirSync(DIR, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** GET with patience: the free service answers 429 when asked too fast, so wait and try again. */
async function get(url: string, kind: 'json' | 'bytes'): Promise<any> {
  for (let attempt = 1; attempt <= 6; attempt++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (r.status === 429 || r.status >= 500) { await sleep(3000 * attempt); continue; }
    if (!r.ok) { const body = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 220); throw new Error(`HTTP ${r.status} for ${url.split('?')[0]}${body ? ` | ${body}` : ''}`); }
    return kind === 'json' ? r.json() : Buffer.from(await r.arrayBuffer());
  }
  throw new Error('the service kept saying "too many requests"; wait a minute and run again');
}

try {
  const have = () => readdirSync(DIR).filter((f) => /\.jpe?g$/i.test(f)).length;
  const start = have();
  if (start >= count) { console.log(`${start} sharp photos are already in ${DIR}/. Next: npm run photos:api`); process.exit(0); }
  const sp = await get(`${API}/splits?dataset=${encodeURIComponent(DATASET)}`, 'json');
  const first = (sp.splits ?? []).find((s: any) => s.split === 'train') ?? sp.splits?.[0];
  if (!first) throw new Error('the dataset has no splits (it may have moved)');
  const step = Math.max(1, Math.floor(POOL / count)); // spread picks over the pool so ages, skin tones and light differ
  let skipped = 0;
  for (let page = 0; page * 100 < POOL && have() < count; page++) {
    const rows = await get(`${API}/rows?dataset=${encodeURIComponent(DATASET)}&config=${encodeURIComponent(first.config)}&split=${encodeURIComponent(first.split)}&offset=${page * 100}&length=100`, 'json').catch((e: Error) => { console.log(`\npage ${page} skipped: ${e.message}`); return null; });
    for (const item of rows?.rows ?? []) {
      if (have() >= count) break;
      const idx: number = item.row_idx;
      if (idx % step !== 0) continue;
      const file = `${DIR}/ffhq-${idx}.jpg`;
      if (existsSync(file)) continue;
      const img = item.row?.image;
      const src = typeof img === 'string' ? img : img?.src;
      if (typeof src !== 'string') { skipped++; continue; }
      try { writeFileSync(file, await get(src, 'bytes')); process.stdout.write('.'); await sleep(300); } catch (e) { skipped++; console.log(`\nskipped ${idx}: ${(e as Error).message}`); }
    }
    await sleep(800);
  }
  writeFileSync(`${DIR}/README.txt`, `Faces from ${DATASET} (FFHQ, NVIDIA, CC BY-NC-SA 4.0). For testing only. Not for use in the app. Do not commit.\n`);
  console.log(`\n${have()} sharp photos in ${DIR}/ (${skipped} skipped). Next: npm run photos:api`);
  if (!have()) process.exit(1);
} catch (e) {
  console.error(`Could not download: ${(e as Error).message}. Check your internet. You can also put any sharp face photos (JPG/PNG) into ${DIR}/ yourself.`);
  process.exit(1);
}
