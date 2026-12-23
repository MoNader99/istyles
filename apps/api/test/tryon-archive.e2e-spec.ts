import sharp from 'sharp';
import { bootTestApp, newUser, resetDb, testJpeg } from './helpers.js';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const bin = (r: any, cb: any) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); };

describe('try-on archive and image caching', () => {
  let t: Awaited<ReturnType<typeof bootTestApp>>;
  beforeAll(async () => { t = await bootTestApp(); await resetDb(t.db); });
  afterAll(async () => { await t.app.close(); });

  async function finishedTryOn(token: string, userId: string) {
    const up = async (kind: string, w: number, h: number) =>
      (await t.http().post(`/v1/assets?kind=${kind}`).set(auth(token)).attach('file', await testJpeg({ r: 120, g: 90, b: 60 }, w, h), 'x.jpg').expect(201)).body.id as string;
    const person = await up('BODY_PHOTO_TRYON', 300, 450);
    const result = await up('GARMENT_ORIGINAL', 800, 1200);     // stands in for a result image
    const req = await t.db.tryOnRequest.create({ data: { userId, personAssetId: person, garmentItemIds: [], provider: 'render', status: 'COMPLETED' } });
    await t.db.tryOnResult.create({ data: { requestId: req.id, assetId: result, provider: 'render', model: 'scenario', isMock: false, disclaimer: 'SCENARIO' } });
    return { id: req.id, result };
  }

  it('archives, lists the archive, unarchives and deletes for good; only for the owner', async () => {
    const a = await newUser(t.app);
    const b = await newUser(t.app);
    const one = await finishedTryOn(a.token, a.id);
    const two = await finishedTryOn(a.token, a.id);
    const ids = async (q = '') => ((await t.http().get(`/v1/tryon${q}`).set(auth(a.token)).expect(200)).body as { id: string }[]).map((x) => x.id);

    expect((await ids()).sort()).toEqual([one.id, two.id].sort());
    await t.http().post(`/v1/tryon/${one.id}/archive`).set(auth(b.token)).expect(404);
    const arch = (await t.http().post(`/v1/tryon/${one.id}/archive`).set(auth(a.token)).expect(200)).body;
    expect(arch.archivedAt).toBeTruthy();
    expect(await ids()).toEqual([two.id]);
    expect(await ids('?archived=true')).toEqual([one.id]);
    await t.http().get(`/v1/assets/${one.result}/content`).set(auth(a.token)).expect(200);   // archived keeps the image

    await t.http().post(`/v1/tryon/${one.id}/unarchive`).set(auth(a.token)).expect(200);
    expect((await ids()).sort()).toEqual([one.id, two.id].sort());
    expect(await ids('?archived=true')).toEqual([]);

    await t.http().post(`/v1/tryon/${one.id}/archive`).set(auth(a.token)).expect(200);
    await t.http().delete(`/v1/tryon/${one.id}`).set(auth(b.token)).expect(404);
    await t.http().delete(`/v1/tryon/${one.id}`).set(auth(a.token)).expect(204);
    expect(await ids('?archived=true')).toEqual([]);
    await t.http().get(`/v1/assets/${one.result}/content`).set(auth(a.token)).expect(404);   // image shredded
    expect((await t.db.asset.findUniqueOrThrow({ where: { id: one.result } })).wrappedKey.length).toBe(0);
  });

  it('serves thumbnails, lets the owner cache images, never caches measurement photos', async () => {
    const a = await newUser(t.app);
    const b = await newUser(t.app);
    const { result } = await finishedTryOn(a.token, a.id);
    const full = await t.http().get(`/v1/assets/${result}/content`).set(auth(a.token)).buffer(true).parse(bin).expect(200);
    expect(full.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect((await sharp(full.body).metadata()).width).toBe(800);

    const th = await t.http().get(`/v1/assets/${result}/content?w=320`).set(auth(a.token)).buffer(true).parse(bin).expect(200);
    expect(th.headers['content-type']).toMatch(/image\/webp/);
    const meta = await sharp(th.body).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 320, 480]);
    const again = await t.http().get(`/v1/assets/${result}/content?w=320`).set(auth(a.token)).buffer(true).parse(bin).expect(200);
    expect(Buffer.compare(again.body, th.body)).toBe(0);
    expect((await sharp((await t.http().get(`/v1/assets/${result}/content?w=999`).set(auth(a.token)).buffer(true).parse(bin)).body).metadata()).width).toBe(800);

    await t.http().get(`/v1/assets/${result}/content?w=320`).set(auth(a.token)).set('If-None-Match', th.headers.etag).expect(304);
    expect(th.headers.etag).not.toBe(full.headers.etag);
    await t.http().get(`/v1/assets/${result}/content?w=320`).set(auth(b.token)).set('If-None-Match', th.headers.etag).expect(404);

    const m = (await t.http().post('/v1/assets?kind=BODY_PHOTO_MEASUREMENT').set(auth(a.token)).attach('file', await testJpeg(), 'm.jpg').expect(201)).body.id;
    const mr = await t.http().get(`/v1/assets/${m}/content`).set(auth(a.token)).expect(200);
    expect(mr.headers['cache-control']).toBe('private, no-store');

    await t.http().delete(`/v1/assets/${result}`).set(auth(a.token)).expect(204);
    await t.http().get(`/v1/assets/${result}/content?w=320`).set(auth(a.token)).expect(404);   // thumbnail gone with it
  });
});
