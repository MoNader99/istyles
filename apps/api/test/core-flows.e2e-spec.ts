import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { bootTestApp, newUser, resetDb, testJpeg } from './helpers.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import { AI_PROVIDER, type AiProvider } from '../src/ai/provider.js';
import { isPublicAddress } from '../src/wardrobe/safe-fetch.js';
import { resetEnvForTests } from '../src/config/env.js';
import { LocalAiProvider } from '../src/ai/local.provider.js';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('core flows', () => {
  let t: Awaited<ReturnType<typeof bootTestApp>>;
  let jobs: JobsService;
  let shop: Server;
  let shopUrl: string;
  let productJpeg: Buffer;

  beforeAll(async () => {
    t = await bootTestApp();
    jobs = t.app.get(JobsService);
    await resetDb(t.db);
    productJpeg = await testJpeg({ r: 20, g: 30, b: 90 }, 80, 80);
    shop = createServer((req, res) => {
      const base = `http://${req.headers.host}`;
      if (req.url === '/robots.txt') return res.writeHead(200, { 'content-type': 'text/plain' }).end('User-agent: *\nDisallow: /private\n');
      if (req.url === '/p/shirt')
        return res.writeHead(200, { 'content-type': 'text/html' }).end(`<html><head>
          <script type="application/ld+json">${JSON.stringify({
            '@context': 'https://schema.org', '@type': 'Product', name: 'SCENARIO Oxford Shirt', brand: { '@type': 'Brand', name: 'Fictional Co' },
            category: 'Shirts', color: 'Navy', image: [`${base}/img/shirt.jpg`], offers: { price: '49.90', priceCurrency: 'egp' },
            hasVariant: [{ sku: 'S-NVY-M', name: 'Oxford Navy M', color: 'Navy', size: 'M', image: `${base}/img/shirt.jpg`, offers: { price: 49.9, priceCurrency: 'EGP' } }],
          })}</script></head><body></body></html>`);
      if (req.url === '/p/blog') return res.writeHead(200, { 'content-type': 'text/html' }).end('<html><head><title>Blog</title></head></html>');
      if (req.url === '/private/x') return res.writeHead(200, { 'content-type': 'text/html' }).end('<html></html>');
      if (req.url === '/redirect-internal') return res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }).end();
      if (req.url === '/redirect-private-https') return res.writeHead(301, { location: 'https://10.1.2.3/admin' }).end();
      if (req.url === '/img/shirt.jpg') return res.writeHead(200, { 'content-type': 'image/jpeg' }).end(productJpeg);
      if (req.url === '/huge') { res.writeHead(200, { 'content-type': 'text/html' }); res.write('x'.repeat(3_100_000)); return res.end(); }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => shop.listen(0, '127.0.0.1', r));
    shopUrl = `http://127.0.0.1:${(shop.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    shop.close();
    await t.app.close();
  });
  const drain = async () => { for (let i = 0; i < 50 && (await t.db.aiJob.count({ where: { status: 'QUEUED' } })); i++) await jobs.tick(8); };
  const allowLocalShop = (on: boolean) => { process.env.IMPORT_TEST_ALLOW_HOSTS = on ? '127.0.0.1' : ''; resetEnvForTests(); };
  afterEach(() => allowLocalShop(false));

  async function uploadGarment(token: string, color = { r: 200, g: 30, b: 30 }, w = 64, h = 64) {
    const r = await t.http().post('/v1/assets?kind=GARMENT_ORIGINAL').set(auth(token)).attach('file', await testJpeg(color, w, h), 'g.jpg').expect(201);
    return r.body.id as string;
  }
  async function addItem(token: string, color?: { r: number; g: number; b: number }, extra: Record<string, unknown> = {}) {
    const assetId = await uploadGarment(token, color);
    return (await t.http().post('/v1/wardrobe/items').set(auth(token)).send({ assetId, ...extra }).expect(201)).body as { item: { id: string }; jobId: string };
  }

  describe('SSRF protection', () => {
    it.each(['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.3.4', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1', '224.0.0.1'])(
      'blocks %s', (ip) => expect(isPublicAddress(ip)).toBe(false));
    it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('allows %s', (ip) => expect(isPublicAddress(ip)).toBe(true));

    it('rejects invalid, non-https, credentialed, odd-port and internal URLs', async () => {
      const u = await newUser(t.app);
      for (const url of ['not a url', 'ftp://example.com/x', 'http://example.com/x', 'https://user:pw@example.com/x',
        'https://example.com:8443/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://localhost/x', 'https://metadata.google.internal/x', `${shopUrl}/p/shirt`])
        await t.http().post('/v1/wardrobe/import').set(auth(u.token)).send({ url }).expect(400);
    });

    it('re-validates redirects to internal addresses', async () => {
      allowLocalShop(true);
      const u = await newUser(t.app);
      // only 127.0.0.1 is test-allowlisted; the redirect hop to the cloud-metadata IP must be refused
      const r = await t.http().post('/v1/wardrobe/import').set(auth(u.token)).send({ url: `${shopUrl}/redirect-internal` }).expect(400);
      expect(r.body.message).toMatch(/not allowed|Only https/);
      const r2 = await t.http().post('/v1/wardrobe/import').set(auth(u.token)).send({ url: `${shopUrl}/redirect-private-https` }).expect(400);
      expect(r2.body.message).toMatch(/not allowed/);
    });
  });

  describe('URL import', () => {
    it('extracts product data, confirms variant, creates item and processes it', async () => {
      allowLocalShop(true);
      const u = await newUser(t.app);
      const p = await t.http().post('/v1/wardrobe/import').set(auth(u.token)).send({ url: `${shopUrl}/p/shirt` }).expect(200);
      expect(p.body).toMatchObject({ supported: true, name: 'SCENARIO Oxford Shirt', brand: 'Fictional Co', category: 'tops', priceMinor: 4990, currency: 'EGP' });
      expect(p.body.variants[0]).toMatchObject({ color: 'Navy', size: 'M' });

      // cannot use confirm as an open proxy to arbitrary URLs
      await t.http().post(`/v1/wardrobe/import/${p.body.sourceUrlId}/confirm`).set(auth(u.token)).send({ imageUrl: 'https://evil.example/x.jpg' }).expect(400);
      // another user cannot confirm my import
      const other = await newUser(t.app);
      await t.http().post(`/v1/wardrobe/import/${p.body.sourceUrlId}/confirm`).set(auth(other.token)).send({ imageUrl: p.body.imageUrls[0] }).expect(404);

      const c = await t.http().post(`/v1/wardrobe/import/${p.body.sourceUrlId}/confirm`).set(auth(u.token))
        .send({ imageUrl: p.body.imageUrls[0], variantId: p.body.variants[0].id }).expect(201);
      await jobs.tick();
      const item = (await t.http().get(`/v1/wardrobe/items/${c.body.item.id}`).set(auth(u.token)).expect(200)).body;
      expect(item).toMatchObject({ status: 'READY', name: 'Oxford Navy M', brand: 'Fictional Co', priceMinor: 4990, currency: 'EGP' });
      expect(item.category.slug).toBe('tops');
      expect(item.sourceUrl.url).toContain('/p/shirt');
      expect(item.colors).toEqual(['navy']); // retailer color treated as user-confirmed, not overwritten by mock AI
    });

    it('unsupported pages, robots-disallowed paths and oversized pages fall back to image upload', async () => {
      allowLocalShop(true);
      const u = await newUser(t.app);
      for (const path of ['/p/blog', '/private/x', '/huge', '/missing']) {
        const r = await t.http().post('/v1/wardrobe/import').set(auth(u.token)).send({ url: `${shopUrl}${path}` }).expect(200);
        expect(r.body).toMatchObject({ supported: false, fallback: 'image_upload' });
      }
    });
  });

  describe('wardrobe + garment processing', () => {
    it('processes asynchronously, labels mock output, accepts corrections, isolates users', async () => {
      const a = await newUser(t.app);
      const b = await newUser(t.app);
      const { item, jobId } = await addItem(a.token);
      expect((await t.http().get(`/v1/jobs/${jobId}`).set(auth(a.token))).body.status).toBe('QUEUED');
      await jobs.tick();
      const job = (await t.http().get(`/v1/jobs/${jobId}`).set(auth(a.token)).expect(200)).body;
      expect(job.status).toBe('SUCCEEDED');
      const got = (await t.http().get(`/v1/wardrobe/items/${item.id}`).set(auth(a.token))).body;
      expect(got.status).toBe('READY');
      expect(got.colors).toEqual(['red']);
      expect(got.aiLabels).toMatchObject({ isMock: true, provider: 'mock' });
      expect(got.originalAssetId).not.toBe(got.processedAssetId); // original preserved
      const processed = await t.http().get(`/v1/assets/${got.processedAssetId}/content`).set(auth(a.token)).expect(200);
      expect(processed.headers['x-istyles-synthetic']).toBe('mock');

      const patched = await t.http().patch(`/v1/wardrobe/items/${item.id}`).set(auth(a.token)).send({ categorySlug: 'outerwear', colors: ['Burgundy'] }).expect(200);
      expect(patched.body).toMatchObject({ userCorrected: true, colors: ['burgundy'] });
      await t.http().patch(`/v1/wardrobe/items/${item.id}`).set(auth(a.token)).send({ categorySlug: 'made-up' }).expect(400);

      await t.http().get(`/v1/wardrobe/items/${item.id}`).set(auth(b.token)).expect(404);
      await t.http().patch(`/v1/wardrobe/items/${item.id}`).set(auth(b.token)).send({ name: 'x' }).expect(404);
      await t.http().delete(`/v1/wardrobe/items/${item.id}`).set(auth(b.token)).expect(404);
      await t.http().get(`/v1/jobs/${jobId}`).set(auth(b.token)).expect(404);
      await t.http().get(`/v1/assets/${got.processedAssetId}/content`).set(auth(b.token)).expect(404);
      expect((await t.http().get('/v1/wardrobe/items').set(auth(b.token))).body).toHaveLength(0);
      // B cannot create an item from A's asset
      await t.http().post('/v1/wardrobe/items').set(auth(b.token)).send({ assetId: got.originalAssetId }).expect(404);

      await t.http().put(`/v1/wardrobe/items/${item.id}/favorite`).set(auth(a.token)).expect(200);
      expect((await t.http().get('/v1/wardrobe/items?favorite=true').set(auth(a.token))).body).toHaveLength(1);
      await t.http().delete(`/v1/wardrobe/items/${item.id}`).set(auth(a.token)).expect(204);
      await t.http().get(`/v1/assets/${got.processedAssetId}/content`).set(auth(a.token)).expect(404);
    });

    it('AI fills only fields the user left empty', async () => {
      const a = await newUser(t.app);
      const { item } = await addItem(a.token, { r: 25, g: 35, b: 80 }, { categorySlug: 'outerwear' });
      await drain();
      const got = (await t.http().get(`/v1/wardrobe/items/${item.id}`).set(auth(a.token))).body;
      expect(got.category.slug).toBe('outerwear'); // user choice kept
      expect(got.colors).toEqual(['navy']); // AI filled the empty field
      const { item: i2 } = await addItem(a.token, { r: 25, g: 35, b: 80 }, { colors: ['black'] });
      await drain();
      expect((await t.http().get(`/v1/wardrobe/items/${i2.id}`).set(auth(a.token))).body.colors).toEqual(['black']);
    });

    it('AI jobs cannot run indefinitely: a hung provider is cut off and the credit refunded', async () => {
      const a = await newUser(t.app);
      const ai = t.app.get<AiProvider>(AI_PROVIDER);
      const orig = ai.analyzeGarment;
      ai.analyzeGarment = () => new Promise(() => {}); // ignores the abort signal entirely
      try {
        const { item, jobId } = await addItem(a.token);
        await t.db.aiJob.update({ where: { id: jobId }, data: { timeoutSec: 1 } });
        const t0 = Date.now();
        await jobs.tick();
        expect(Date.now() - t0).toBeLessThan(5000);
        const j = await t.db.aiJob.findUniqueOrThrow({ where: { id: jobId } });
        expect(j.status).toBe('TIMED_OUT');
        expect(await t.db.creditLedger.count({ where: { jobId } })).toBe(0);
        expect((await t.db.wardrobeItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe('FAILED');
      } finally {
        ai.analyzeGarment = orig;
      }
    });

    it('reaps jobs abandoned by a crashed worker', async () => {
      const a = await newUser(t.app);
      const { jobId } = await addItem(a.token);
      await t.db.aiJob.update({ where: { id: jobId }, data: { status: 'RUNNING', startedAt: new Date(Date.now() - 3_600_000) } });
      await jobs.reapStale();
      expect((await t.db.aiJob.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('TIMED_OUT');
      expect(await t.db.creditLedger.count({ where: { jobId } })).toBe(0);
    });

    it('keeps job times in UTC whatever the database time zone, so a running job is not reaped early', async () => {
      await t.db.$executeRawUnsafe(`SET TIME ZONE 'Africa/Cairo'`);
      const a = await newUser(t.app);
      const { jobId } = await addItem(a.token);
      await t.db.aiJob.update({ where: { id: jobId }, data: { status: 'RUNNING', startedAt: new Date(Date.now() - 30_000) } });
      await jobs.reapStale();
      expect((await t.db.aiJob.findUniqueOrThrow({ where: { id: jobId } })).status).toBe('RUNNING');
      await t.db.aiJob.update({ where: { id: jobId }, data: { status: 'QUEUED', startedAt: null } });
      await jobs.tick(5);
      const done = await t.db.aiJob.findUniqueOrThrow({ where: { id: jobId } });
      expect(Math.abs(done.startedAt!.getTime() - Date.now())).toBeLessThan(120_000);
    });
  });

  describe('outfits, looks, recommendations', () => {
    it('builds outfits only from own items and recommends from the wardrobe', async () => {
      const a = await newUser(t.app);
      const b = await newUser(t.app);
      const top = await addItem(a.token, { r: 240, g: 240, b: 240 }, { categorySlug: 'tops', colors: ['white'] });
      const bottom = await addItem(a.token, { r: 25, g: 35, b: 80 }, { categorySlug: 'bottoms', colors: ['navy'] });
      const shoes = await addItem(a.token, { r: 20, g: 20, b: 20 }, { categorySlug: 'shoes', colors: ['black'] });
      const bItem = await addItem(b.token);
      await jobs.tick(5);

      await t.http().post('/v1/outfits').set(auth(a.token)).send({ name: 'Mix', itemIds: [top.item.id, bItem.item.id] }).expect(400);
      const o = await t.http().post('/v1/outfits').set(auth(a.token)).send({ name: 'Office', occasion: 'work', itemIds: [top.item.id, bottom.item.id] }).expect(201);
      expect(o.body.items).toHaveLength(2);
      const up = await t.http().patch(`/v1/outfits/${o.body.id}`).set(auth(a.token)).send({ itemIds: [top.item.id, bottom.item.id, shoes.item.id], isFavorite: true }).expect(200);
      expect(up.body).toMatchObject({ isFavorite: true });
      expect(up.body.items.map((i: { wardrobeItemId: string }) => i.wardrobeItemId)).toEqual([top.item.id, bottom.item.id, shoes.item.id]);
      await t.http().get(`/v1/outfits/${o.body.id}`).set(auth(b.token)).expect(404);
      await t.http().post('/v1/looks').set(auth(b.token)).send({ outfitId: o.body.id }).expect(404);
      await t.http().post('/v1/looks').set(auth(a.token)).send({ outfitId: o.body.id, note: 'Monday' }).expect(201);

      await t.http().put('/v1/me/preferences').set(auth(a.token)).send({ favoriteColors: ['navy'] }).expect(200);
      const rec = await t.http().post('/v1/recommendations').set(auth(a.token)).send({ occasion: 'office', season: 'summer', count: 2, idempotencyKey: 'rec-key-0001' }).expect(201);
      const again = await t.http().post('/v1/recommendations').set(auth(a.token)).send({ occasion: 'office', season: 'summer', count: 2, idempotencyKey: 'rec-key-0001' }).expect(201);
      expect(again.body).toMatchObject({ jobId: rec.body.jobId, deduplicated: true });
      await jobs.tick();
      const j = (await t.http().get(`/v1/jobs/${rec.body.jobId}`).set(auth(a.token))).body;
      expect(j.status).toBe('SUCCEEDED');
      const s = j.result.suggestions[0];
      expect(s.itemIds).toEqual([top.item.id, bottom.item.id, shoes.item.id]);
      expect(s.reason).toContain('navy');
      expect(j.result.suggestions.flatMap((x: { itemIds: string[] }) => x.itemIds)).not.toContain(bItem.item.id);
    });
  });

  describe('virtual try-on', () => {
    it('requires consent, dedupes requests, charges once, labels mock output, isolates users', async () => {
      const a = await newUser(t.app);
      const b = await newUser(t.app);
      const garment = await addItem(a.token, undefined, { categorySlug: 'tops' });
      const garment2 = await addItem(a.token, { r: 0, g: 120, b: 0 });
      await jobs.tick(5);
      const person = (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).attach('file', await testJpeg({ r: 180, g: 160, b: 140 }, 300, 400), 'me.jpg').expect(201)).body.id;
      const body = { personAssetId: person, garmentItemIds: [garment.item.id], idempotencyKey: 'tap-0000001' };

      const denied = await t.http().post('/v1/tryon').set(auth(a.token)).send(body).expect(403);
      expect(denied.body.consentType).toBe('BODY_PHOTO_PROCESSING_LOCAL');
      await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);

      await t.http().post('/v1/tryon').set(auth(a.token)).send({ ...body, garmentItemIds: Array(31).fill(garment.item.id) }).expect(400); // at most 30 pieces in an outfit
      await t.http().post('/v1/tryon').set(auth(a.token)).send({ ...body, garmentItemIds: [] }).expect(400);
      void garment2;
      await t.http().post('/v1/tryon').set(auth(b.token)).send(body).expect(404); // B can't use A's photo
      await t.http().post('/v1/tryon').set(auth(a.token)).send({ ...body, personAssetId: garment.item.id }).expect(404);

      const before = await t.db.creditLedger.count({ where: { userId: a.id, kind: 'TRYON' } });
      const [r1, r2, r3] = await Promise.all([1, 2, 3].map(() => t.http().post('/v1/tryon').set(auth(a.token)).send(body)));
      for (const r of [r1, r2, r3]) expect(r.status).toBe(201);
      expect(new Set([r1.body.jobId, r2.body.jobId, r3.body.jobId]).size).toBe(1);
      expect(await t.db.aiJob.count({ where: { userId: a.id, type: 'TRYON' } })).toBe(1);
      expect(await t.db.creditLedger.count({ where: { userId: a.id, kind: 'TRYON' } })).toBe(before + 1);

      await jobs.tick();
      const res = (await t.http().get(`/v1/tryon/${r1.body.requestId}`).set(auth(a.token)).expect(200)).body;
      expect(res.status).toBe('COMPLETED');
      expect(res.results).toHaveLength(1);
      expect(res.results[0]).toMatchObject({ isMock: true });
      expect(res.results[0].disclaimer).toMatch(/MOCK PREVIEW/);
      expect(res.results[0].disclaimer).toMatch(/does not show physical fit/);
      const img = await t.http().get(`/v1/assets/${res.results[0].assetId}/content`).set(auth(a.token)).buffer(true)
        .parse((r, cb) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
      expect(img.headers['x-istyles-synthetic']).toBe('mock');
      expect((await sharp(img.body as Buffer).metadata()).width).toBe(768);
      await t.http().get(`/v1/tryon/${r1.body.requestId}`).set(auth(b.token)).expect(404);
      await t.http().get(`/v1/assets/${res.results[0].assetId}/content`).set(auth(b.token)).expect(404);
      await t.http().post('/v1/looks').set(auth(a.token)).send({ tryOnResultId: res.results[0].id }).expect(201);
      await t.http().post('/v1/looks').set(auth(b.token)).send({ tryOnResultId: res.results[0].id }).expect(404);
    });

    it('a whole outfit with more pieces than the renderer takes: renders the main pieces, lists the rest, never fails', async () => {
      const a = await newUser(t.app);
      await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);
      const acc = [];
      for (let k = 0; k < 6; k++) acc.push((await addItem(a.token, { r: 10 * k, g: 90, b: 40 }, { categorySlug: 'accessories' })).item.id);
      const bag = (await addItem(a.token, { r: 5, g: 5, b: 200 }, { categorySlug: 'bags' })).item.id;
      const top = (await addItem(a.token, { r: 200, g: 5, b: 5 }, { categorySlug: 'tops' })).item.id;
      const bottom = (await addItem(a.token, { r: 5, g: 200, b: 5 }, { categorySlug: 'bottoms' })).item.id;
      await jobs.tick(9);
      const person = (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).attach('file', await testJpeg({ r: 170, g: 150, b: 130 }, 300, 400), 'me.jpg').expect(201)).body.id;
      const all = [...acc, bag, top, bottom];                                   // 9 pieces, accessories first
      const r = (await t.http().post('/v1/tryon').set(auth(a.token)).send({ personAssetId: person, garmentItemIds: all, idempotencyKey: 'outfit-nine-01' }).expect(201)).body;
      expect(r.notShown).toHaveLength(3);
      expect(r.notShown.every((x: { reason: string }) => x.reason === 'try-on shows up to 6 pieces')).toBe(true);
      const req = await t.db.tryOnRequest.findUniqueOrThrow({ where: { id: r.requestId } });
      expect(req.garmentItemIds).toHaveLength(6);
      expect(req.garmentItemIds).toEqual(expect.arrayContaining([top, bottom, bag]));  // the look comes first
      await jobs.tick();
      expect((await t.http().get(`/v1/tryon/${r.requestId}`).set(auth(a.token)).expect(200)).body.status).toBe('COMPLETED');
    });

    it('local provider: rejects unsupported categories before charging, sends one garment over loopback, labels real output, refunds on failure', async () => {
      const bodies: string[] = [];
      let fail = false;
      const png = await sharp({ create: { width: 576, height: 864, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer();
      const fake: Server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          bodies.push(`${req.method} ${req.url}\n${Buffer.concat(chunks).toString('latin1')}`);
          if (fail) { res.writeHead(500).end('boom'); return; }
          res.writeHead(200, { 'content-type': 'image/png' }).end(png);
        });
      });
      await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
      const prevUrl = process.env.LOCAL_AI_URL;
      process.env.LOCAL_AI_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
      resetEnvForTests();
      const local = new LocalAiProvider();
      const ai = t.app.get<AiProvider>(AI_PROVIDER) as AiProvider & { meta: AiProvider['meta'] };
      const orig = { meta: ai.meta, tryOn: ai.tryOn };
      Object.assign(ai, { meta: local.meta, tryOn: local.tryOn.bind(local) });
      try {
        const a = await newUser(t.app);
        await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);
        const shoe = await addItem(a.token, undefined, { categorySlug: 'shoes' });
        const top = await addItem(a.token, undefined, { categorySlug: 'tops' });
        await jobs.tick(5);
        const person = (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).attach('file', await testJpeg(), 'p.jpg').expect(201)).body.id;

        const rej = await t.http().post('/v1/tryon').set(auth(a.token)).send({ personAssetId: person, garmentItemIds: [shoe.item.id], idempotencyKey: 'local-shoe-1' }).expect(400);
        expect(rej.body.supportedCategories).toEqual(['tops', 'outerwear', 'bottoms', 'dresses']);
        expect(await t.db.aiJob.count({ where: { userId: a.id, type: 'TRYON' } })).toBe(0); // nothing queued, nothing charged

        const ok = (await t.http().post('/v1/tryon').set(auth(a.token)).send({ personAssetId: person, garmentItemIds: [top.item.id], idempotencyKey: 'local-top-1' }).expect(201)).body;
        await jobs.tick();
        expect(bodies).toHaveLength(1);
        expect(bodies[0]).toMatch(/^POST \/tryon/);
        expect(bodies[0]).toMatch(/name="person"/);
        expect(bodies[0]).toMatch(/name="garment_image"/);
        expect(bodies[0]).toMatch(/name="category"\r\n\r\ntops\r\n/);
        const res = (await t.http().get(`/v1/tryon/${ok.requestId}`).set(auth(a.token)).expect(200)).body;
        expect(res.status).toBe('COMPLETED');
        expect(res.results[0]).toMatchObject({ isMock: false, provider: 'local' });
        expect(res.results[0].disclaimer).toMatch(/does not show physical fit/);
        expect(res.results[0].disclaimer).not.toMatch(/MOCK/);
        const img = await t.http().get(`/v1/assets/${res.results[0].assetId}/content`).set(auth(a.token)).expect(200);
        expect(img.headers['x-istyles-synthetic']).toBeUndefined();
        expect(img.headers['content-type']).toBe('image/png'); // true type of the provider's PNG, not a hard-coded JPEG

        fail = true;
        const bad = (await t.http().post('/v1/tryon').set(auth(a.token)).send({ personAssetId: person, garmentItemIds: [top.item.id], idempotencyKey: 'local-top-2' }).expect(201)).body;
        await jobs.tick();
        expect((await t.db.aiJob.findUniqueOrThrow({ where: { id: bad.jobId } })).status).toBe('FAILED');
        expect(await t.db.creditLedger.count({ where: { jobId: bad.jobId } })).toBe(0); // refunded
        expect((await t.http().get(`/v1/tryon/${bad.requestId}`).set(auth(a.token))).body.status).toBe('FAILED');
      } finally {
        Object.assign(ai, orig);
        if (prevUrl === undefined) delete process.env.LOCAL_AI_URL; else process.env.LOCAL_AI_URL = prevUrl;
        resetEnvForTests();
        await new Promise((r) => fake.close(r));
      }
    });

    it('local provider: the garment shape from the AI service is stored as aiLabels.shape', async () => {
      const shape = { sleeve: 'long', length: 'waist', fit: 'regular', neckline: 'collar', legs: null, silhouette: null, rise: null };
      const png = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 20, g: 30, b: 80, alpha: 1 } } }).png().toBuffer();
      const paths: string[] = [];
      const fake: Server = createServer((req, res) => {
        req.resume();
        req.on('end', () => {
          paths.push(req.url ?? '');
          if (req.url === '/garment/analyze') {
            res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
              name: 'Navy Bomber Jacket', category: 'outerwear', colors: ['navy'], pattern: 'solid',
              attributes: { source: 'Gemini gemini-3.5-flash-lite' }, confidence: 0.85, shape,
            }));
          } else res.writeHead(200, { 'content-type': 'image/png' }).end(png);
        });
      });
      await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
      const prevUrl = process.env.LOCAL_AI_URL;
      process.env.LOCAL_AI_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
      resetEnvForTests();
      const local = new LocalAiProvider();
      const ai = t.app.get<AiProvider>(AI_PROVIDER) as AiProvider & { meta: AiProvider['meta'] };
      const orig = { meta: ai.meta, analyzeGarment: ai.analyzeGarment, catalogImage: ai.catalogImage };
      Object.assign(ai, { meta: local.meta, analyzeGarment: local.analyzeGarment.bind(local), catalogImage: local.catalogImage.bind(local) });
      try {
        const a = await newUser(t.app);
        const { item } = await addItem(a.token);
        await jobs.tick();
        expect(paths).toEqual(['/garment/analyze', '/garment/catalog']);
        const got = (await t.http().get(`/v1/wardrobe/items/${item.id}`).set(auth(a.token)).expect(200)).body;
        expect(got.status).toBe('READY');
        expect(got.aiLabels.shape).toEqual(shape);
        expect(got.aiLabels).toMatchObject({ category: 'outerwear', provider: 'local', isMock: false });
      } finally {
        Object.assign(ai, orig);
        if (prevUrl === undefined) delete process.env.LOCAL_AI_URL; else process.env.LOCAL_AI_URL = prevUrl;
        resetEnvForTests();
        await new Promise((r) => fake.close(r));
      }
    });

    it('enforces monthly quota', async () => {
      const a = await newUser(t.app);
      await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);
      const g = await addItem(a.token);
      const person = (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).attach('file', await testJpeg(), 'p.jpg')).body.id;
      const limit = (await t.http().get('/v1/me/quota').set(auth(a.token))).body.find((q: { kind: string }) => q.kind === 'TRYON').limit;
      for (let i = 0; i < limit; i++)
        await t.http().post('/v1/tryon').set(auth(a.token)).send({ personAssetId: person, garmentItemIds: [g.item.id], idempotencyKey: `quota-key-${i}` }).expect(201);
      await t.http().post('/v1/tryon').set(auth(a.token)).send({ personAssetId: person, garmentItemIds: [g.item.id], idempotencyKey: 'quota-key-over' }).expect(402);
    });
  });

  describe('outfit try-on', () => {
    it('tries a saved outfit on in one request (all its pieces), while a one-piece model still refuses outfits', async () => {
      const a = await newUser(t.app);
      const top = await addItem(a.token, undefined, { categorySlug: 'tops' });
      const bottom = await addItem(a.token, { r: 20, g: 30, b: 90 }, { categorySlug: 'bottoms' });
      const shoes = await addItem(a.token, { r: 40, g: 30, b: 20 }, { categorySlug: 'shoes' });
      await jobs.tick(5);
      const ids = [top.item.id, bottom.item.id, shoes.item.id];
      const outfit = (await t.http().post('/v1/outfits').set(auth(a.token)).send({ name: 'Weekend', itemIds: ids }).expect(201)).body;
      const person = (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).attach('file', await testJpeg(), 'p.jpg').expect(201)).body.id;
      await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);

      const r = await t.http().post('/v1/tryon').set(auth(a.token)).send({ personAssetId: person, garmentItemIds: ids, outfitId: outfit.id, idempotencyKey: 'outfit-tap-001' }).expect(201);
      await jobs.tick(10);
      const res = (await t.http().get(`/v1/tryon/${r.body.requestId}`).set(auth(a.token)).expect(200)).body;
      expect(res).toMatchObject({ status: 'COMPLETED', outfitId: outfit.id });
      expect([...res.garmentItemIds].sort()).toEqual([...ids].sort());
      expect(res.results[0]).toMatchObject({ isMock: true });
      // history lists it with its pieces; someone else cannot see or delete it; the owner can delete it
      const hist = (await t.http().get('/v1/tryon').set(auth(a.token)).expect(200)).body;
      expect(hist[0]).toMatchObject({ id: r.body.requestId, outfitName: 'Weekend' });
      expect(hist[0].pieces.map((x: { id: string }) => x.id).sort()).toEqual([...ids].sort());
      expect(hist[0].pieces[0].category.slug).toBeTruthy();
      const b = await newUser(t.app);
      expect((await t.http().get('/v1/tryon').set(auth(b.token)).expect(200)).body).toEqual([]);
      await t.http().delete(`/v1/tryon/${r.body.requestId}`).set(auth(b.token)).expect(404);
      const resultAsset = res.results[0].assetId;
      await t.http().delete(`/v1/tryon/${r.body.requestId}`).set(auth(a.token)).expect(204);
      await t.http().get(`/v1/tryon/${r.body.requestId}`).set(auth(a.token)).expect(404);
      await t.http().get(`/v1/assets/${resultAsset}/content`).set(auth(a.token)).expect(404);


      const ai = t.app.get<AiProvider>(AI_PROVIDER) as AiProvider & { meta: AiProvider['meta'] };
      const orig = ai.meta;
      Object.assign(ai, { meta: new LocalAiProvider().meta });
      try {
        const no = await t.http().post('/v1/tryon').set(auth(a.token)).send({ personAssetId: person, garmentItemIds: [top.item.id, bottom.item.id], idempotencyKey: 'outfit-tap-002' }).expect(400);
        expect(no.body.message).toMatch(/1 to 1 piece/);
      } finally { Object.assign(ai, { meta: orig }); }
    });
  });

  describe('guided capture: try-on photo check', () => {
    it('needs consent, checks only own try-on photos over loopback, passes advice through, degrades when offline', async () => {
      const seen: string[] = [];
      const fake: Server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          seen.push(`${req.method} ${req.url} ${Buffer.concat(chunks).length}`);
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(req.url === '/garment/check-photo'
            ? { usable: true, reasons: ['cut_off'], retake_advice: ['Step back so the whole sleeve is in the photo.'] }
            : { usable: true, issues: ['feet_cut', 'dark'], advice: ['Step back so your shoes are in the photo.', 'Face a window for brighter light.'] }));
        });
      });
      await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
      const prevUrl = process.env.LOCAL_AI_URL;
      process.env.LOCAL_AI_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
      resetEnvForTests();
      try {
        const a = await newUser(t.app), b = await newUser(t.app);
        const person = (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).attach('file', await testJpeg(), 'p.jpg').expect(201)).body.id;
        const garment = (await t.http().post('/v1/assets?kind=GARMENT_ORIGINAL').set(auth(a.token)).attach('file', await testJpeg(), 'g.jpg').expect(201)).body.id;

        await t.http().post(`/v1/assets/${person}/photo-check`).set(auth(a.token)).expect(403);
        expect(seen).toHaveLength(0); // nothing processed before consent
        await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);

        const ok = await t.http().post(`/v1/assets/${person}/photo-check`).set(auth(a.token)).expect(200);
        expect(ok.body).toEqual({ available: true, usable: true, issues: ['feet_cut', 'dark'], advice: ['Step back so your shoes are in the photo.', 'Face a window for brighter light.'] });
        expect(seen).toHaveLength(1);
        expect(seen[0]).toMatch(/^POST \/render\/check-photo \d+$/);

        await t.http().post(`/v1/assets/${garment}/photo-check`).set(auth(a.token)).expect(400);
        await t.http().post('/v1/me/consents').set(auth(b.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);
        await t.http().post(`/v1/assets/${person}/photo-check`).set(auth(b.token)).expect(404); // other users' photos don't exist for you
        expect(seen).toHaveLength(1);

        // garment photos: checked without being stored, signed-in users only
        await t.http().post('/v1/assets/garment-photo-check').attach('file', await testJpeg(), 'g.jpg').expect(401);
        const before = await t.db.asset.count();
        const g = await t.http().post('/v1/assets/garment-photo-check').set(auth(a.token)).attach('file', await testJpeg(), 'g.jpg').expect(200);
        expect(g.body).toEqual({ available: true, usable: true, issues: ['cut_off'], advice: ['Step back so the whole sleeve is in the photo.'] });
        expect(await t.db.asset.count()).toBe(before);
        expect(seen.at(-1)).toMatch(/^POST \/garment\/check-photo \d+$/);

        await new Promise<void>((r) => fake.close(() => r()));
        const off = await t.http().post(`/v1/assets/${person}/photo-check`).set(auth(a.token)).expect(200);
        expect(off.body).toEqual({ available: false, issues: [], advice: [] });
      } finally {
        fake.close();
        if (prevUrl === undefined) delete process.env.LOCAL_AI_URL; else process.env.LOCAL_AI_URL = prevUrl;
        resetEnvForTests();
      }
    });
  });

  describe('profile + account deletion', () => {
    it('stores measurements encrypted and deletes the whole account', async () => {
      const a = await newUser(t.app);
      const b = await newUser(t.app);
      await t.http().post('/v1/me/measurements').set(auth(a.token)).send({ heightCm: 171, waistCm: 70 }).expect(201);
      await t.http().post('/v1/me/measurements').set(auth(a.token)).send({ heightCm: -1 }).expect(400);
      await t.http().post('/v1/me/measurements').set(auth(a.token)).send({ secret: 1 }).expect(400);
      const raw = await t.db.bodyMeasurement.findFirstOrThrow({ where: { userId: a.id } });
      expect(Buffer.from(raw.payloadEnc).toString('utf8')).not.toContain('171');
      const me = (await t.http().get('/v1/me').set(auth(a.token))).body;
      expect(me.measurements.values).toEqual({ heightCm: 171, waistCm: 70 });
      expect(me.profile.bodySetupMode).toBe('MANUAL_MEASUREMENTS');
      await t.http().put('/v1/me/profile').set(auth(a.token)).send({ bodySetupMode: 'SKIPPED' }).expect(200);

      const { item } = await addItem(a.token);
      await drain();
      const photo = (await t.http().post('/v1/assets?kind=BODY_PHOTO_MEASUREMENT').set(auth(a.token)).attach('file', await testJpeg(), 'b.jpg')).body.id;
      const keys = (await t.db.asset.findMany({ where: { userId: a.id } })).map((x) => x.storageKey);
      expect(keys.length).toBeGreaterThanOrEqual(3);

      await t.http().delete('/v1/me').set(auth(a.token)).send({ password: 'wrong', confirm: 'DELETE' }).expect(401);
      await t.http().delete('/v1/me').set(auth(a.token)).send({ password: 'correct horse battery' }).expect(400);
      const del = await t.http().delete('/v1/me').set(auth(a.token)).send({ password: 'correct horse battery', confirm: 'DELETE' }).expect(200);
      expect(del.body.deleted).toBe(true);

      await t.http().get('/v1/me').set(auth(a.token)).expect(401);
      await t.http().post('/v1/auth/login').send({ email: a.email, password: 'correct horse battery' }).expect(401);
      expect(await t.db.user.count({ where: { id: a.id } })).toBe(0);
      expect(await t.db.asset.count({ where: { userId: a.id } })).toBe(0);
      expect(await t.db.wardrobeItem.count({ where: { id: item.id } })).toBe(0);
      expect(await t.db.bodyMeasurement.count({ where: { userId: a.id } })).toBe(0);
      const { access } = await import('node:fs/promises');
      for (const k of keys) await expect(access(`${process.env.STORAGE_DIR}/${k}`)).rejects.toThrow();
      expect((await t.db.dataDeletionRequest.findUniqueOrThrow({ where: { id: del.body.receiptId } })).status).toBe('COMPLETED');
      void photo;
      // other user unaffected
      await t.http().get('/v1/me').set(auth(b.token)).expect(200);
    });
  });
});
