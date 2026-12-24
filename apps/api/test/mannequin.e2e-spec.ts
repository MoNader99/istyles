import sharp from 'sharp';
import { bootTestApp, newUser, resetDb, testJpeg } from './helpers.js';
import { JobsService } from '../src/jobs/jobs.service.js';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
type U = Awaited<ReturnType<typeof newUser>>;

/** SCENARIO trousers on a cream backdrop, like a product photo (fictional, synthetic). */
const trousers = () => sharp(Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="#F3EEE5"/>' +
  '<path d="M100,20 L300,20 L300,480 L215,480 L200,170 L185,480 L100,480 Z" fill="#2B3A55"/></svg>')).png().toBuffer();

const SHAPE = {
  base: 'feminine', tone: 'stone', height: 0.44, weight: 0.5, muscle: 0.5, shoulders: 0.5, bust: 0.62, waist: 0.4,
  belly: 0.2, hips: 0.7, butt: 0.66, thighs: 0.55, calves: 0.5, arms: 0.45, legs: 0.5, preset: 'f-hourglass',
};

/** The mannequin: closet pieces measured and cut out for it, and the user's own body shape (private). */
describe('mannequin', () => {
  let t: Awaited<ReturnType<typeof bootTestApp>>;
  let jobs: JobsService;

  beforeAll(async () => {
    t = await bootTestApp();
    jobs = t.app.get(JobsService);
    await resetDb(t.db);
  });
  afterAll(async () => { await t.app.close(); });

  const drain = async () => { for (let i = 0; i < 50 && (await t.db.aiJob.count({ where: { status: 'QUEUED' } })); i++) await jobs.tick(8); };
  const addPiece = async (u: U) => {
    const asset = (await t.http().post('/v1/assets?kind=GARMENT_ORIGINAL').set(auth(u.token)).attach('file', await trousers(), 'p.png').expect(201)).body;
    const { item } = (await t.http().post('/v1/wardrobe/items').set(auth(u.token)).send({ assetId: asset.id, name: 'SCENARIO trousers' }).expect(201)).body;
    await drain();
    return (await t.http().get(`/v1/wardrobe/items/${item.id}`).set(auth(u.token)).expect(200)).body as { originalAssetId: string; processedAssetId: string };
  };
  const premium = async (u: U) => {
    const plan = await t.db.subscriptionPlan.findUniqueOrThrow({ where: { code: 'founder' } });
    await t.db.userEntitlement.create({ data: { userId: u.id, planId: plan.id, startsAt: new Date() } });
  };

  it('measures a closet piece without AI: waistband, crotch and both legs', async () => {
    const u = await newUser(t.app);
    const piece = await addPiece(u);
    for (const id of [piece.originalAssetId, piece.processedAssetId]) {
      const fit = (await t.http().get(`/v1/assets/${id}/fit?kind=bottom`).set(auth(u.token)).expect(200)).body;
      expect(fit).toMatchObject({ kind: 'bottom', measured: true });
      expect(fit.legs).toHaveLength(2);
      expect(fit.ratios.inseam).toBeGreaterThan(1.2);       // full-length trousers, not shorts
    }
    await t.http().get(`/v1/assets/${piece.originalAssetId}/fit?kind=hat`).set(auth(u.token)).expect(400);
    await t.http().get(`/v1/assets/${piece.originalAssetId}/fit`).set(auth(u.token)).expect(400);
  });

  it('cuts a piece out onto transparency', async () => {
    const u = await newUser(t.app);
    const piece = await addPiece(u);
    const r = await t.http().get(`/v1/assets/${piece.originalAssetId}/content?cutout=1`).set(auth(u.token)).buffer(true)
      .parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); })
      .expect(200);
    expect(r.headers['content-type']).toBe('image/png');
    const { data, info } = await sharp(r.body as Buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(data[3]).toBe(0);                                                    // the corner: backdrop removed
    const mid = (Math.round(info.height * 0.15) * info.width + Math.round(info.width / 2)) * 4;
    expect(data[mid + 3]).toBe(255);                                            // the waistband: kept
    // a second request is answered from cache with the same ETag
    const again = await t.http().get(`/v1/assets/${piece.originalAssetId}/content?cutout=1`).set(auth(u.token)).set('If-None-Match', r.headers.etag).expect(304);
    expect(again.headers.etag).toBe(r.headers.etag);
  });

  it('never measures or cuts out body photos, and strangers see nothing', async () => {
    const u = await newUser(t.app), stranger = await newUser(t.app);
    const body = (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(u.token)).attach('file', await testJpeg(), 'b.jpg').expect(201)).body;
    await t.http().get(`/v1/assets/${body.id}/fit?kind=top`).set(auth(u.token)).expect(400);
    await t.http().get(`/v1/assets/${body.id}/content?cutout=1`).set(auth(u.token)).expect(400);
    const piece = await addPiece(u);
    await t.http().get(`/v1/assets/${piece.originalAssetId}/fit?kind=bottom`).set(auth(stranger.token)).expect(404);
    await t.http().get(`/v1/assets/${piece.originalAssetId}/content?cutout=1`).set(auth(stranger.token)).expect(404);
  });

  it('lets a connected partner dress the mannequin in your pieces, never in your photos', async () => {
    const a = await newUser(t.app), b = await newUser(t.app);
    await premium(b);
    const code = (await t.http().get('/v1/couple').set(auth(b.token)).expect(200)).body.code;
    await t.http().post('/v1/couple/link').set(auth(a.token)).send({ code }).expect(200);
    const piece = await addPiece(b);
    await t.http().get(`/v1/assets/${piece.processedAssetId}/fit?kind=bottom`).set(auth(a.token)).expect(200);
    await t.http().get(`/v1/assets/${piece.processedAssetId}/content?cutout=1&w=320`).set(auth(a.token)).expect(200);
    const body = (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(b.token)).attach('file', await testJpeg(), 'b.jpg').expect(201)).body;
    await t.http().get(`/v1/assets/${body.id}/fit?kind=top`).set(auth(a.token)).expect(404);
    await t.http().get(`/v1/assets/${body.id}/content?cutout=1`).set(auth(a.token)).expect(404);
  });

  it('keeps the user’s own body shape, encrypted and private', async () => {
    const u = await newUser(t.app), other = await newUser(t.app);
    expect((await t.http().get('/v1/me/mannequin').set(auth(u.token)).expect(200)).body).toEqual({ shape: null });
    expect((await t.http().put('/v1/me/mannequin').set(auth(u.token)).send(SHAPE).expect(200)).body).toEqual({ shape: SHAPE });
    expect((await t.http().get('/v1/me/mannequin').set(auth(u.token)).expect(200)).body).toEqual({ shape: SHAPE });
    // stored encrypted: the raw column does not contain the values
    const row = await t.db.profile.findUniqueOrThrow({ where: { userId: u.id } });
    expect(Buffer.from(row.mannequinEnc!).toString('utf8')).not.toContain('hourglass');
    // never in other responses, and each user only ever gets their own
    const me = (await t.http().get('/v1/me').set(auth(u.token)).expect(200)).body;
    expect(JSON.stringify(me)).not.toContain('mannequin');
    const prof = (await t.http().put('/v1/me/profile').set(auth(u.token)).send({ displayName: 'SCENARIO Sam' }).expect(200)).body;
    expect(prof).not.toHaveProperty('mannequinEnc');
    expect((await t.http().get('/v1/me/mannequin').set(auth(other.token)).expect(200)).body).toEqual({ shape: null });
  });

  it('rejects a shape that is out of range or carries unknown fields', async () => {
    const u = await newUser(t.app);
    await t.http().put('/v1/me/mannequin').set(auth(u.token)).send({ ...SHAPE, bust: 1.5 }).expect(400);
    await t.http().put('/v1/me/mannequin').set(auth(u.token)).send({ ...SHAPE, face: 0.5 }).expect(400);
    await t.http().put('/v1/me/mannequin').set(auth(u.token)).send({ ...SHAPE, base: 'other' }).expect(400);
    const { height: _drop, ...missing } = SHAPE;
    await t.http().put('/v1/me/mannequin').set(auth(u.token)).send(missing).expect(400);
    expect((await t.http().get('/v1/me/mannequin').set(auth(u.token)).expect(200)).body).toEqual({ shape: null });
  });
});
