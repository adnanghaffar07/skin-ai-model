import { MockProvider } from './providers/mock-provider.ts';
import { runScan } from './pipeline.ts';

const q = { age: 28, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
const res = await runScan(new MockProvider(), { imageBytes: new Uint8Array(), mimeType: 'image/jpeg' }, q);
console.log(JSON.stringify(res, null, 2));
