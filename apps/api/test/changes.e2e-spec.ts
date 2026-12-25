import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { bootTestApp, newUser, resetDb, testJpeg } from './helpers.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import { resetEnvForTests } from '../src/config/env.js';
import { NEW_PHOTO_TIP } from '../src/changes/changes.js';
import { AssetsService } from '../src/assets/assets.service.js';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('picture changes (user-asked, one request each, limited per picture by plan)', () => {
  let t: Awaited<ReturnType<typeof bootTestApp>>;
  let jobs: JobsService;
  let fake: Server;
  const seen: string[] = [];
  let mode: 'ok' | 'blocked' = 'ok';
  let sameImage: string | undefined;
  const prevUrl = process.env.LOCAL_AI_URL;

  beforeAll(async () => {
    t = await bootTestApp(); await resetDb(t.db); jobs = t.app.get(JobsService);
    let k = 0;
    fake = createServer((req, res) => {
      let b = ''; req.setEncoding('latin1'); req.on('data', (c) => (b += c)); req.on('end', async () => {
        const img = (await testJpeg({ r: (40 * ++k) % 255, g: 140, b: (90 + 50 * k) % 255 }, 120, 180)).toString('base64');
        seen.push(`${req.method} ${req.url}\n${b.replace(/[^\x20-\x7e\r\n]/g, '')}`);
        if (mode === 'blocked') {
          res.writeHead(422, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ detail: { blocked: 'strip', message: "Underwear always stays on in I Styles pictures, so this change can't be made." } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ image_b64: sameImage ?? img, mime: 'image/jpeg', provider: 'local', model: 'local' }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    process.env.LOCAL_AI_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`; resetEnvForTests();
  });
  afterAll(async () => {
    if (prevUrl === undefined) delete process.env.LOCAL_AI_URL; else process.env.LOCAL_AI_URL = prevUrl;
    resetEnvForTests();
    await new Promise((r) => fake.close(r));
    await t.app.close();
  });

  const field = (body: string, name: string) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(body)?.[1];

  it('closet piece: free plan has 2 changes; failed changes do not count; the change replaces the product photo', async () => {
    const a = await newUser(t.app);
    const b = await newUser(t.app);
    const up = (await t.http().post('/v1/assets?kind=GARMENT_ORIGINAL').set(auth(a.token)).attach('file', await testJpeg(), 'g.jpg').expect(201)).body.id;
    const { item } = (await t.http().post('/v1/wardrobe/items').set(auth(a.token)).send({ assetId: up, categorySlug: 'tops' }).expect(201)).body;
    await jobs.tick();
    const first = (await t.db.wardrobeItem.findUniqueOrThrow({ where: { id: item.id } })).processedAssetId!;
    // a front view made from the first picture, for the mannequin
    const front = await t.app.get(AssetsService).storeSanitized(a.id, 'GARMENT_FRONT', await testJpeg({ r: 3, g: 77, b: 160 }), 'image/jpeg', 64, 96);
    await t.db.wardrobeItem.update({ where: { id: item.id }, data: { frontAssetId: front.id } });
    expect((await t.http().get(`/v1/changes/item/${item.id}`).set(auth(a.token)).expect(200)).body).toEqual({ used: 0, limit: 2, remaining: 2, tip: null });
    await t.http().get(`/v1/changes/item/${item.id}`).set(auth(b.token)).expect(404);                 // owner only
    await t.http().post(`/v1/changes/item/${item.id}`).set(auth(a.token)).send({ instruction: 'ab' }).expect(400);

    const c1 = (await t.http().post(`/v1/changes/item/${item.id}`).set(auth(a.token)).send({ instruction: 'make the collar white' }).expect(201)).body;
    expect(c1).toMatchObject({ deduplicated: false, used: 1, limit: 2, remaining: 1, tip: null });
    const again = (await t.http().post(`/v1/changes/item/${item.id}`).set(auth(a.token)).send({ instruction: 'something else' }).expect(201)).body;
    expect(again).toMatchObject({ jobId: c1.jobId, deduplicated: true });                                // one at a time
    const n = seen.length;
    await jobs.tick();
    expect(seen.length - n).toBe(1);                                                                       // exactly one request
    expect(seen[n]).toMatch(/^POST \/render\/edit/);
    expect(field(seen[n], 'kind')).toBe('product');
    expect(field(seen[n], 'instruction')).toBe('make the collar white');
    expect(seen[n]).toContain('name="reference"');                                                         // the real garment
    const j1 = (await t.http().get(`/v1/jobs/${c1.jobId}`).set(auth(a.token)).expect(200)).body;
    expect(j1.status).toBe('SUCCEEDED');
    const now = (await t.db.wardrobeItem.findUniqueOrThrow({ where: { id: item.id } })).processedAssetId!;
    expect(now).toBe(j1.result.assetId);
    expect(now).not.toBe(first);
    expect((await t.db.asset.findUniqueOrThrow({ where: { id: first } })).status).toBe('DELETED');
    await t.http().get(`/v1/assets/${now}/content`).set(auth(a.token)).expect(200);
    // the front view showed the old picture: gone, so the mannequin wears the changed cut-out
    expect((await t.db.wardrobeItem.findUniqueOrThrow({ where: { id: item.id } })).frontAssetId).toBeNull();
    expect((await t.db.asset.findUniqueOrThrow({ where: { id: front.id } })).status).toBe('DELETED');

    mode = 'blocked';                                                                                      // refused: not counted
    const bad = (await t.http().post(`/v1/changes/item/${item.id}`).set(auth(a.token)).send({ instruction: 'something odd' }).expect(201)).body;
    await jobs.tick();
    const jb = (await t.http().get(`/v1/jobs/${bad.jobId}`).set(auth(a.token)).expect(200)).body;
    expect(jb.status).toBe('FAILED');
    expect(jb.error).toMatch(/Underwear always stays on/);
    expect((await t.http().get(`/v1/changes/item/${item.id}`).set(auth(a.token)).expect(200)).body.used).toBe(1);
    mode = 'ok';

    await t.http().post(`/v1/changes/item/${item.id}`).set(auth(a.token)).send({ instruction: 'shorter sleeves' }).expect(201);
    await jobs.tick();
    const full = await t.http().post(`/v1/changes/item/${item.id}`).set(auth(a.token)).send({ instruction: 'one more' }).expect(402);
    expect(full.body).toMatchObject({ used: 2, limit: 2 });
    expect(full.body.message).toMatch(/all 2 changes/);
  });

  it('studio photo: higher plans get more, a tip after 3 changes, the hidden upload is kept, dress rules are sent', async () => {
    const a = await newUser(t.app);
    await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);
    await t.http().put('/v1/me/profile').set(auth(a.token)).send({ hijab: true, baseLayer: 'bra_briefs' }).expect(200);
    const founder = await t.db.subscriptionPlan.upsert({ where: { code: 'founder' }, update: {},
      create: { code: 'founder', name: 'Founder (test)', monthlyTryOns: 100, monthlyAiRequests: 100, monthlyGarmentJobs: 100 } });
    await t.db.userEntitlement.create({ data: { userId: a.id, planId: founder.id } });
    const upload = async (r: number) => (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).attach('file', await testJpeg({ r, g: 80, b: 80 }), 'p.jpg').expect(201)).body.id as string;
    const plain = await upload(20);
    await t.http().post(`/v1/changes/photo/${plain}`).set(auth(a.token)).send({ instruction: 'a red jacket' }).expect(400);   // not AI-made
    const root = await upload(120);
    let studio = await upload(220);
    await t.db.asset.update({ where: { id: studio }, data: { sourceAssetId: root } });
    await t.db.asset.update({ where: { id: root }, data: { kind: 'BODY_PHOTO_ORIGINAL' } });

    for (let k = 1; k <= 4; k++) {
      const rr = await t.http().post(`/v1/changes/photo/${studio}`).set(auth(a.token)).send({ instruction: `change ${k} of the jacket` });
      expect([rr.status, rr.body]).toEqual([201, expect.anything()]);
      const r = rr.body;
      expect(r).toMatchObject({ used: k, limit: 10, remaining: 10 - k, tip: k >= 3 ? NEW_PHOTO_TIP : null });
      const n = seen.length;
      await jobs.tick();
      expect(field(seen[n], 'kind')).toBe('person');
      expect(field(seen[n], 'rules')).toBe('{"base_layer":"bra_briefs","hijab":true,"child":false}');
      const j = (await t.http().get(`/v1/jobs/${r.jobId}`).set(auth(a.token)).expect(200)).body;
      expect(j.status).toBe('SUCCEEDED');
      const made = await t.db.asset.findUniqueOrThrow({ where: { id: j.result.assetId } });
      expect(made).toMatchObject({ kind: 'BODY_PHOTO_TRYON', sourceAssetId: root, status: 'ACTIVE' });
      expect((await t.db.asset.findUniqueOrThrow({ where: { id: studio } })).status).toBe('DELETED');
      expect((await t.db.asset.findUniqueOrThrow({ where: { id: root } })).status).toBe('ACTIVE');    // upload kept
      studio = made.id;                                                                                  // the count follows the picture
    }
    expect((await t.http().get(`/v1/changes/photo/${studio}`).set(auth(a.token)).expect(200)).body).toEqual({ used: 4, limit: 10, remaining: 6, tip: NEW_PHOTO_TIP });

    // a result identical to the current picture is no change: refused, not counted, the picture stays
    const same = (await t.http().get(`/v1/assets/${studio}/content`).set(auth(a.token)).buffer(true)
      .parse((r, cb) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); })).body as Buffer;
    sameImage = same.toString('base64');
    const r5 = (await t.http().post(`/v1/changes/photo/${studio}`).set(auth(a.token)).send({ instruction: 'nothing really' }).expect(201)).body;
    await jobs.tick();
    sameImage = undefined;
    expect((await t.http().get(`/v1/jobs/${r5.jobId}`).set(auth(a.token)).expect(200)).body.error).toMatch(/no difference/);
    expect((await t.db.asset.findUniqueOrThrow({ where: { id: studio } })).status).toBe('ACTIVE');
    expect((await t.http().get(`/v1/changes/photo/${studio}`).set(auth(a.token)).expect(200)).body.used).toBe(4);
  });

  it('try-on result: a change is added to the same try-on, the original stays, measurements and rules are sent', async () => {
    const a = await newUser(t.app);
    const b = await newUser(t.app);
    const upload = async (r: number) => (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).attach('file', await testJpeg({ r, g: 30, b: 200 }), 'p.jpg').expect(201)).body.id as string;
    const person = await upload(10);
    const shown = await upload(250);
    await t.db.asset.update({ where: { id: shown }, data: { kind: 'TRYON_RESULT' } });
    const req = await t.db.tryOnRequest.create({ data: { userId: a.id, personAssetId: person, garmentItemIds: [], provider: 'render', status: 'COMPLETED' } });
    const orig = await t.db.tryOnResult.create({ data: { requestId: req.id, assetId: shown, provider: 'render', isMock: false, disclaimer: 'Fit preview.' } });

    await t.http().post(`/v1/changes/tryon/${orig.id}`).set(auth(a.token)).send({ instruction: 'make the bag black' }).expect(403);   // consent first
    await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);
    await t.http().post('/v1/me/measurements').set(auth(a.token)).send({ heightCm: 165, weightKg: 60 }).expect(201);
    await t.http().post(`/v1/changes/tryon/${orig.id}`).set(auth(b.token)).send({ instruction: 'make the bag black' }).expect(404);   // owner only

    const c = (await t.http().post(`/v1/changes/tryon/${orig.id}`).set(auth(a.token)).send({ instruction: 'make the bag black' }).expect(201)).body;
    expect(c).toMatchObject({ used: 1, limit: 2, remaining: 1 });
    const n = seen.length;
    await jobs.tick();
    expect(seen.length - n).toBe(1);
    expect(field(seen[n], 'kind')).toBe('person');
    expect(field(seen[n], 'body')).toBe('{"heightCm":165,"weightKg":60}');
    expect(field(seen[n], 'rules')).toBeDefined();
    const j = (await t.http().get(`/v1/jobs/${c.jobId}`).set(auth(a.token)).expect(200)).body;
    expect(j.status).toBe('SUCCEEDED');

    const tryon = (await t.http().get(`/v1/tryon/${req.id}`).set(auth(a.token)).expect(200)).body;
    expect(tryon.results.map((r: { id: string }) => r.id)).toEqual([orig.id, j.result.resultId]);           // both, original first
    expect(tryon.results[1]).toMatchObject({ editOfId: orig.id, instruction: 'make the bag black', assetId: j.result.assetId, isMock: false });
    expect((await t.db.asset.findUniqueOrThrow({ where: { id: shown } })).status).toBe('ACTIVE');            // original kept
    await t.http().get(`/v1/assets/${j.result.assetId}/content`).set(auth(a.token)).expect(200);

    // the edited picture can be changed again; the count is per try-on
    const c2 = (await t.http().post(`/v1/changes/tryon/${j.result.resultId}`).set(auth(a.token)).send({ instruction: 'sunglasses on' }).expect(201)).body;
    expect(c2.used).toBe(2);
    await jobs.tick();
    expect((await t.http().get(`/v1/tryon/${req.id}`).set(auth(a.token)).expect(200)).body.results).toHaveLength(3);
    await t.http().post(`/v1/changes/tryon/${orig.id}`).set(auth(a.token)).send({ instruction: 'one more' }).expect(402);
  });
});
