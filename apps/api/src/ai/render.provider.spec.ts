import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { outfitSpec, RenderTryOnProvider } from './render.provider.js';
import { resetEnvForTests } from '../config/env.js';

// the provider reads the API config; unit tests give it inert values (no database or storage is touched)
process.env.DATABASE_URL ??= 'postgresql://unit:unit@127.0.0.1:1/unit';
process.env.STORAGE_DIR ??= '/nonexistent-unit-test';
process.env.STORAGE_MASTER_KEY ??= Buffer.alloc(32, 1).toString('base64');
resetEnvForTests();

const g = (category: string, name: string, colors: string[] = []) => ({ data: Buffer.alloc(0), category, name, colors });

describe('outfitSpec', () => {
  it('maps wardrobe categories to renderer slots, with a shirt as the base and a knit over it', () => {
    const spec = outfitSpec([
      g('tops', 'Wool blend knit jumper', ['burgundy']), g('outerwear', 'Wool overshirt'), g('tops', 'Oxford shirt', ['white']),
      g('bottoms', 'Straight jeans'), g('shoes', 'Leather loafers'), g('accessories', 'Leather belt'),
    ]).map((s) => [s.item.name, s.item.slot, s.item.color]);
    expect(spec).toEqual([
      ['Wool overshirt', 'outer', ''], ['Oxford shirt', 'base', 'white'], ['Straight jeans', 'bottom', ''],
      ['Leather loafers', 'shoes', ''], ['Leather belt', 'accessory', ''], ['Wool blend knit jumper', 'mid', 'burgundy'],
    ]);
  });
  it('of two outer pieces the long coat stays on top and the cropped jacket goes under it', () => {
    const spec = outfitSpec([g('outerwear', 'Classic trench coat'), g('outerwear', 'Faux fur jacket')]).map((s) => [s.item.name, s.item.slot]);
    expect(spec).toEqual([['Classic trench coat', 'outer'], ['Faux fur jacket', 'mid']]);
  });
  it('dresses and modest wear are full-body pieces; activewear trousers are bottoms', () => {
    expect(outfitSpec([g('dresses', 'Midi dress')])[0].item.slot).toBe('full');
    expect(outfitSpec([g('modestwear', 'Abaya')])[0].item.slot).toBe('full');
    expect(outfitSpec([g('activewear', 'Running leggings')])[0].item.slot).toBe('bottom');
    expect(outfitSpec([g('activewear', 'Training tee')])[0].item.slot).toBe('base');
  });
});

describe('RenderTryOnProvider', () => {
  it('sends the person, every piece flattened to JPEG and the outfit spec; returns the renderer images best first', async () => {
    let body = '';
    const png = await sharp({ create: { width: 8, height: 12, channels: 3, background: '#888' } }).png().toBuffer();
    const fake = createServer((req, res) => {
      const c: Buffer[] = []; req.on('data', (x: Buffer) => c.push(x));
      req.on('end', () => {
        body = `${req.method} ${req.url}\n${Buffer.concat(c).toString('latin1')}`;
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ images: [{ image_b64: png.toString('base64'), mime: 'image/png', rank: 1 }, { png_b64: png.toString('base64'), rank: 2 }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const prev = process.env.LOCAL_AI_URL;
    process.env.LOCAL_AI_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`; resetEnvForTests();
    try {
      const cut = await sharp({ create: { width: 10, height: 10, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
      const out = await new RenderTryOnProvider().tryOn({ person: png, garments: [{ data: cut, category: 'tops', name: 'Tee' }, { data: cut, category: 'bottoms', name: 'Jeans' }] }, AbortSignal.timeout(5000));
      expect(out).toHaveLength(2);
      expect(body.startsWith('POST /render/tryon')).toBe(true);
      expect(body.match(/name="garments"/g)).toHaveLength(2);
      expect(body).toContain('[{"name":"Tee","slot":"base","color":""},{"name":"Jeans","slot":"bottom","color":""}]');
      expect(body.match(/\xff\xd8\xff/g)?.length).toBe(2); // both cut-outs re-encoded as JPEG (no transparency)
    } finally {
      fake.close();
      if (prev === undefined) delete process.env.LOCAL_AI_URL; else process.env.LOCAL_AI_URL = prev;
      resetEnvForTests();
    }
  });
  it('sends the dress rules and piece details; a dress-rule refusal (422) is a final failure with the reason', async () => {
    let body = ''; let status = 422;
    const fake = createServer((req, res) => {
      const c: Buffer[] = []; req.on('data', (x: Buffer) => c.push(x));
      req.on('end', () => {
        body = Buffer.concat(c).toString('latin1');
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(status === 422
          ? { detail: { blocked: 'skin bare', message: "This outfit can't be shown on your photo." } } : { detail: 'bad outfit' }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    const prev = process.env.LOCAL_AI_URL;
    process.env.LOCAL_AI_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`; resetEnvForTests();
    try {
      const png = await sharp({ create: { width: 8, height: 12, channels: 3, background: '#888' } }).png().toBuffer();
      const input = { person: png, garments: [{ data: png, category: 'dresses', name: 'Slip dress', details: 'spaghetti straps, mini length' }],
                      rules: { baseLayer: 'bra_briefs' as const, hijab: true } };
      const err = await new RenderTryOnProvider().tryOn(input, AbortSignal.timeout(5000)).catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).constructor.name).toBe('PermanentJobError');
      expect((err as Error).message).toBe("This outfit can't be shown on your photo.");
      expect(body).toContain('{"base_layer":"bra_briefs","hijab":true,"child":false}');
      expect(body).toContain('"details":"spaghetti straps, mini length"');
      status = 422;
      const none = await new RenderTryOnProvider().tryOn({ ...input, rules: undefined }, AbortSignal.timeout(5000)).catch(() => null);
      expect(none).toBeNull();
      expect(body).toContain('{"base_layer":"","hijab":false,"child":false}');       // no rules: plain defaults, never missing
    } finally {
      fake.close();
      if (prev === undefined) delete process.env.LOCAL_AI_URL; else process.env.LOCAL_AI_URL = prev;
      resetEnvForTests();
    }
  });
  it('rejects an empty or oversized outfit before calling the renderer', async () => {
    await expect(new RenderTryOnProvider().tryOn({ person: Buffer.alloc(0), garments: [] }, AbortSignal.timeout(1000))).rejects.toThrow('1-6');
  });
});
