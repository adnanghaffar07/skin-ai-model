// One-off check that a Gemini image call works (API key or Vertex). NOT wired to the app.
// Usage: npm run hello -- path/to/test-photo.jpg
// Use public/test photos only, never real user faces.
import { readFileSync } from 'node:fs';
import { GoogleGenAI } from '@google/genai';
import { authFromEnv, clientOptions, withRetry, withTimeout } from './providers/gemini-client.ts';

const imagePath = process.argv[2];
if (!imagePath) {
  console.error('Usage: node src/gemini-hello.mjs <image.jpg|png|webp>');
  process.exit(1);
}
const model = process.env.GEMINI_MODEL;
if (!model) {
  console.error('Set GEMINI_MODEL (see .env.example).');
  process.exit(1);
}

const mimeType = imagePath.endsWith('.png') ? 'image/png'
  : imagePath.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
const schema = readFileSync(new URL('../schemas/assessment.schema.json', import.meta.url), 'utf8');

const ai = new GoogleGenAI(clientOptions(authFromEnv()));

const prompt = `Describe only visible, cosmetic skin features in this photo.
Do not diagnose any disease or name medicines. Use "unknown" when unsure.
Return JSON matching this schema:\n${schema}`;

console.log('Sending photo to ' + model + '...');
const t0 = Date.now();
const response = await withRetry(() => withTimeout(ai.models.generateContent({
  model,
  contents: [{
    role: 'user',
    parts: [
      { inlineData: { mimeType, data: readFileSync(imagePath).toString('base64') } },
      { text: prompt },
    ],
  }],
  config: { responseMimeType: 'application/json' },
}), 60000));
console.error(`(answered in ${((Date.now() - t0) / 1000).toFixed(1)}s)`);

const text = response.text ?? '';
try {
  JSON.parse(text);
  console.log(text);
} catch {
  console.error('Model did not return valid JSON:\n', text);
  process.exit(2);
}
