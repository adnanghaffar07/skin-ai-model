// Downloads test face photos from FairFace (open dataset, licence CC BY 4.0, https://github.com/joojs/fairface) into test-photos/.
// Photos are balanced across 7 race groups, so every skin tone is tested equally. Free, no key needed.
// Usage: npm run photos:get -- [photos per group, default 6]      (6 x 7 groups = 42 photos)
// These photos are for TESTING ONLY. Do not use them in the app, and do not commit them (test-photos/ is in .gitignore).
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { balanced, fileNameFor, type PhotoRow } from './photo-test-utils.ts';

const perGroup = Math.max(1, Math.min(30, Number(process.argv[2] ?? 6)));
const DIR = 'test-photos';
const API = 'https://datasets-server.huggingface.co/rows?dataset=HuggingFaceM4/FairFace&config=0.25&split=validation';
mkdirSync(DIR, { recursive: true });

const rows: PhotoRow[] = [];
for (const offset of [0, 2500, 5000, 7500]) {
  const r = await fetch(`${API}&offset=${offset}&length=100`);
  if (!r.ok) { console.error(`Could not read the FairFace list (HTTP ${r.status}). Check your internet and try again.`); process.exit(1); }
  const j: any = await r.json();
  const names = (field: string): string[] => (j.features ?? []).find((f: any) => f.name === field)?.type?.names ?? [];
  const [ages, genders, races] = [names('age'), names('gender'), names('race')];
  for (const item of j.rows ?? []) {
    const row = item.row;
    const url = row?.image?.src;
    if (typeof url !== 'string') continue;
    rows.push({ race: races[row.race] ?? String(row.race), age: ages[row.age] ?? String(row.age), gender: genders[row.gender] ?? String(row.gender), url, idx: item.row_idx });
  }
}
if (!rows.length) { console.error('The list came back empty. The dataset format may have changed.'); process.exit(1); }

const pick = balanced(rows, perGroup);
let saved = 0;
for (const p of pick) {
  const file = `${DIR}/${fileNameFor(p)}`;
  if (existsSync(file)) { saved++; continue; }
  try {
    const r = await fetch(p.url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    saved++; process.stdout.write('.');
  } catch (e) { console.log(`\nskipped ${p.idx}: ${(e as Error).message}`); }
}
writeFileSync(`${DIR}/README.txt`, 'Photos from FairFace (Karkkainen and Joo, WACV 2021), licence CC BY 4.0: https://github.com/joojs/fairface\nFor testing only. Not for use in the app. Do not commit.\n');
console.log(`\n${saved} photos in ${DIR}/ (${perGroup} per race group). Next: npm run photos:check`);
