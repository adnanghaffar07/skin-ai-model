// npm run eval: runs the evaluation set and writes docs/EVALUATION.md
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { evaluate, toMarkdown } from './eval-core.ts';

const rows = await evaluate();
const live = new URL('../docs/EVALUATION_LIVE.md', import.meta.url); // the live-service section is kept by hand
writeFileSync(new URL('../docs/EVALUATION.md', import.meta.url), toMarkdown(rows) + (existsSync(live) ? readFileSync(live, 'utf8') : ''));
const failed = rows.filter((r) => !r.pass);
console.log(`${rows.length - failed.length} of ${rows.length} checks passed. Report: docs/EVALUATION.md`);
for (const f of failed) console.log(`FAIL [${f.group}] ${f.name}: ${f.detail}`);
process.exit(failed.length ? 1 : 0);
