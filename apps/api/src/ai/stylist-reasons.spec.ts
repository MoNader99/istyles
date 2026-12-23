import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { resetEnvForTests } from '../config/env.js';
import { aiRecommend, labelOf, writeReasons } from './stylist-reasons.js';

const pieces = [
  { id: 'a', name: 'Cream wool overshirt', category: 'outerwear', colors: ['cream'], warmth: 'warm' },
  { id: 'b', name: 'Mid-blue jeans', category: 'bottoms', colors: ['blue'] },
];
const sugg = [{ itemIds: ['a', 'b'], score: 40, reason: 'Neutral palette with at most one accent color' },
  { itemIds: ['b'], score: 10, reason: 'Add shoes to complete it' }];
process.env.DATABASE_URL ??= 'postgresql://unit:unit@127.0.0.1:1/unit';
process.env.STORAGE_DIR ??= '/nonexistent-unit-test';
process.env.STORAGE_MASTER_KEY ??= Buffer.alloc(32, 1).toString('base64');
resetEnvForTests();

let srv: Server | undefined;
const prev = process.env.LOCAL_AI_URL;

async function fake(handler: (body: any) => { status: number; json?: unknown; delayMs?: number }) {
  const seen: any[] = [];
  srv = createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      const body = JSON.parse(b); seen.push(body); const h = handler(body);
      setTimeout(() => { res.writeHead(h.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(h.json ?? {})); }, h.delayMs ?? 0);
    });
  });
  await new Promise<void>((r) => srv!.listen(0, '127.0.0.1', r));
  process.env.LOCAL_AI_URL = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`; resetEnvForTests();
  return seen;
}
afterEach(async () => {
  await new Promise<void>((r) => (srv ? srv.close(() => r()) : r())); srv = undefined;
  if (prev === undefined) delete process.env.LOCAL_AI_URL; else process.env.LOCAL_AI_URL = prev; resetEnvForTests();
});

describe('stylist sentences from the local model', () => {
  it('replaces each rule reason with the sentence and keeps the rule reason', async () => {
    const seen = await fake(() => ({ status: 200, json: { reasons: { '0': 'The cream overshirt layers warmly over your blue jeans.' } } }));
    const out = await writeReasons(sugg, pieces, { occasion: 'office', weather: { tempC: 8, condition: 'rain' } });
    expect(out[0]).toMatchObject({ reason: 'The cream overshirt layers warmly over your blue jeans.', ruleReason: sugg[0].reason, reasonSource: 'local-model', score: 40 });
    expect(out[1]).toMatchObject({ reason: sugg[1].reason, reasonSource: 'rules' });
    expect(seen[0].weather).toEqual({ temp_c: 8, condition: 'rain' });
    expect(seen[0].looks[0].items[0]).toMatchObject({ name: 'Cream wool overshirt', category: 'outerwear', warmth: 'warm' });
  });
  it('keeps the rule reasons when the AI service fails or is unreachable', async () => {
    await fake(() => ({ status: 503 }));
    expect((await writeReasons(sugg, pieces, {})).map((s) => s.reason)).toEqual(sugg.map((s) => s.reason));
    process.env.LOCAL_AI_URL = 'http://127.0.0.1:9'; resetEnvForTests();
    expect((await writeReasons(sugg, pieces, {})).every((s) => s.reasonSource === 'rules')).toBe(true);
  });
  it('rethrows when the job itself is cancelled', async () => {
    await fake(() => ({ status: 200, json: { reasons: {} }, delayMs: 2000 }));
    const ac = new AbortController(); setTimeout(() => ac.abort(new Error('cancelled')), 50);
    await expect(writeReasons(sugg, pieces, {}, ac.signal)).rejects.toThrow('cancelled');
  });
  it('reads formality and warmth from confirmed attributes before AI labels', () => {
    expect(labelOf({ warmth: 'light' }, { warmth: 'warm' }, 'warmth')).toBe('light');
    expect(labelOf(null, { formality: 'smart casual' }, 'formality')).toBe('smart casual');
    expect(labelOf({}, {}, 'warmth')).toBeUndefined();
  });
});

describe('outfit picks from the AI stylist', () => {
  const three = [...pieces, { id: 'c', name: 'White sneakers', category: 'shoes', colors: ['white'] }];
  it('returns validated picks with the provider that chose them', async () => {
    const seen = await fake(() => ({ status: 200, json: { source: 'gemini:gemini-3.5-flash-lite', outfits: [
      { itemIds: ['a', 'b', 'c'], reason: 'Cream over blue with clean white sneakers.' },
      { itemIds: ['a', 'zzz'], reason: 'Invented piece, must be dropped.' },
      { itemIds: ['b'], reason: 'One piece is not an outfit.' },
    ] } }));
    const out = await aiRecommend(three, { occasion: 'office', weather: { tempC: 8 } }, { avoidColors: ['red'] }, 3);
    expect(out).toEqual([{ itemIds: ['a', 'b', 'c'], reason: 'Cream over blue with clean white sneakers.', score: 1, reasonSource: 'ai', model: 'gemini:gemini-3.5-flash-lite' }]);
    expect(seen[0]).toMatchObject({ count: 3, occasion: 'office', avoidColors: ['red'], weather: { temp_c: 8 } });
    expect(seen[0].items).toHaveLength(3);
  });
  it('returns null so the rules run when the stylist has nothing, fails or is slow', async () => {
    await fake(() => ({ status: 200, json: { outfits: [], source: 'unavailable' } }));
    expect(await aiRecommend(three, {}, {}, 3)).toBeNull();
    await new Promise<void>((r) => srv!.close(() => r())); srv = undefined;
    await fake(() => ({ status: 500 }));
    expect(await aiRecommend(three, {}, {}, 3)).toBeNull();
    process.env.LOCAL_AI_URL = 'http://127.0.0.1:9'; resetEnvForTests();
    expect(await aiRecommend(three, {}, {}, 3)).toBeNull();
  });
  it('gives up after its time cap', async () => {
    await fake(() => ({ status: 200, json: { outfits: [{ itemIds: ['a', 'b'], reason: 'late' }] }, delayMs: 7000 }));
    const t0 = Date.now();
    expect(await aiRecommend(three, {}, {}, 3)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(6900);
  }, 10_000);
});
