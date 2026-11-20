// Simple text-only check that the API key and model name work. No photo needed.
// Usage: npm run key-check
import { GoogleGenAI } from '@google/genai';
import { authFromEnv, clientOptions, withRetry, withTimeout } from './providers/gemini-client.ts';

// Optional: npm run key-check -- gemini-3.7-flash   (tries another model name)
const model = process.argv[2] ?? process.env.GEMINI_MODEL;
const key = process.env.GEMINI_API_KEY;
if (!model || !key) {
  console.error('Set GEMINI_API_KEY and GEMINI_MODEL in .env');
  process.exit(1);
}

// Step 1: can this computer reach Google at all? (plain web request, 15s limit)
console.log('Step 1: reaching Google...');
try {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
    headers: { 'x-goog-api-key': key },
    signal: AbortSignal.timeout(15000),
  });
  console.log(`  reached Google, status ${r.status}${r.status === 200 ? ' (key accepted)' : ''}`);
  if (r.status === 200) {
    const names = ((await r.json()).models ?? []).map((m) => m.name.replace('models/', ''));
    console.log(`  "${model}" in your model list: ${names.includes(model) ? 'yes' : 'NO'}`);
    console.log('  available Flash models: ' + names.filter((n) => /^gemini-3.*flash/.test(n) && !/(tts|live|image|preview)/.test(n)).join(', '));
  }
  if (r.status === 400 || r.status === 401 || r.status === 403) {
    console.error('FAIL: key is wrong or not allowed.');
    process.exit(1);
  }
} catch (err) {
  console.error(`FAIL: cannot reach Google (${err?.cause?.code ?? err?.name ?? err}). Check internet, VPN, proxy or firewall.`);
  process.exit(1);
}

// Step 2a: plain web request to the model, no library (shows time and status)
console.log(`Step 2a: plain request to ${model} (60s limit)...`);
{
  const t0 = Date.now();
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'Reply with the single word: ok' }] }] }),
      signal: AbortSignal.timeout(60000),
    });
    const body = await r.text();
    console.log(`  status ${r.status} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    console.log('  ' + body.replace(/\s+/g, ' ').slice(0, 300));
  } catch (err) {
    console.log(`  no answer: ${err?.name === 'TimeoutError' ? 'timed out after 60s' : (err?.cause?.code ?? err)}`);
  }
}

// Step 2b: same question through the Google library (60s limit)
console.log(`Step 2b: library request to ${model}...`);
try {
  const ai = new GoogleGenAI(clientOptions(authFromEnv()));
  const r = await withRetry(() => withTimeout(ai.models.generateContent({
    model,
    contents: 'Reply with the single word: ok',
  }), 60000));
  console.log(`PASS: key and model "${model}" work. Model said: ${(r.text ?? '').trim()}`);
} catch (err) {
  const status = err?.status;
  const why = status === 404 ? 'model name is wrong or retired'
    : status === 401 || status === 403 ? 'key is wrong or not allowed'
    : status === 429 ? 'too many requests or quota used up'
    : status === 503 ? 'Google is busy, try again in a few minutes'
    : status === 'timeout' ? 'no answer in time'
    : 'see message below';
  console.error(`FAIL (status ${status ?? 'none'}): ${why}`);
  console.error(String(err?.message ?? err).slice(0, 300));
  process.exitCode = 1;
}
process.exit();
