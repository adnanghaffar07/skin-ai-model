import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { noLogs } from '../src/providers/gemini-client.ts';

test('API key route asks Google not to log; Vertex does not support the option', () => {
  assert.deepEqual(noLogs({ apiKey: 'k' }), { store: false });
  assert.deepEqual(noLogs({ project: 'p' }), {});
});

test('every Gemini call in the service turns logging off', () => {
  const root = new URL('../src/', import.meta.url);
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts'));
  let calls = 0;
  for (const file of files) {
    const text = readFileSync(new URL(file.replaceAll('\\', '/'), root), 'utf8');
    const made = text.split('models.generateContent(').length - 1;
    calls += made;
    assert.equal(text.split('noLogs(').length - 1 >= made, true, `${file} calls Gemini without noLogs`);
  }
  assert.ok(calls >= 4);
});
