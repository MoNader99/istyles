import { bootTestApp, newUser, resetDb, testJpeg } from './helpers.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import { AssetsService } from '../src/assets/assets.service.js';
import { resetEnvForTests } from '../src/config/env.js';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
type U = Awaited<ReturnType<typeof newUser>>;

/** Couple dressing: fictional SCENARIO users only. */
describe('couple dressing', () => {
  let t: Awaited<ReturnType<typeof bootTestApp>>;
  let jobs: JobsService;

  beforeAll(async () => {
    t = await bootTestApp();
    jobs = t.app.get(JobsService);
    await resetDb(t.db);
  });
  afterAll(async () => { await t.app.close(); });

  const drain = async () => { for (let i = 0; i < 50 && (await t.db.aiJob.count({ where: { status: 'QUEUED' } })); i++) await jobs.tick(8); };
  const premium = async (u: U) => {
    const plan = await t.db.subscriptionPlan.findUniqueOrThrow({ where: { code: 'founder' } });
    return t.db.userEntitlement.create({ data: { userId: u.id, planId: plan.id, startsAt: new Date() } });
  };
  const status = async (u: U) => (await t.http().get('/v1/couple').set(auth(u.token)).expect(200)).body;
  const link = (u: U, code: string) => t.http().post('/v1/couple/link').set(auth(u.token)).send({ code });
  const addItem = async (u: U, color: { r: number; g: number; b: number }, fields: { categorySlug?: string; colors?: string[]; name?: string } = {}) => {
    const asset = (await t.http().post('/v1/assets?kind=GARMENT_ORIGINAL').set(auth(u.token)).attach('file', await testJpeg(color, 64, 64), 'g.jpg').expect(201)).body;
    const { item } = (await t.http().post('/v1/wardrobe/items').set(auth(u.token)).send({ assetId: asset.id, name: fields.name ?? 'SCENARIO piece' }).expect(201)).body;
    await drain();
    if (fields.categorySlug || fields.colors)
      await t.http().patch(`/v1/wardrobe/items/${item.id}`).set(auth(u.token)).send({ categorySlug: fields.categorySlug, colors: fields.colors }).expect(200);
    return (await t.http().get(`/v1/wardrobe/items/${item.id}`).set(auth(u.token)).expect(200)).body as { id: string; originalAssetId: string; processedAssetId: string | null };
  };
  /** Two connected people; `prem` is the premium one. */
  const couple = async () => {
    const a = await newUser(t.app), b = await newUser(t.app);
    await premium(b);
    await link(a, (await status(b)).code).expect(200);
    return { a, b };
  };

  it('shows each user a readable code; free users cannot connect', async () => {
    const a = await newUser(t.app), b = await newUser(t.app);
    const s = await status(a);
    expect(s.code).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    expect(s).toMatchObject({ partner: null, access: false, premium: { me: false, partner: false }, pending: 0 });
    expect((await status(a)).code).toBe(s.code);                                   // stable until renewed
    const r = await link(a, (await status(b)).code).expect(402);
    expect(r.body).toMatchObject({ premium: true });
    expect((await t.http().get('/v1/me/plan').set(auth(a.token)).expect(200)).body).toEqual({ code: 'free', name: 'Free', premium: false });
  });

  it('one premium partner covers both; a code works once, and typing it loosely is fine', async () => {
    const a = await newUser(t.app), b = await newUser(t.app), c = await newUser(t.app);
    await premium(b);
    expect((await t.http().get('/v1/me/plan').set(auth(b.token)).expect(200)).body).toMatchObject({ code: 'founder', premium: true });
    const code = (await status(b)).code as string;
    const typed = ` ${code.toLowerCase().replace('-', ' ')} `;                     // lower case, a space instead of the dash
    const linked = (await link(a, typed).expect(200)).body;
    expect(linked).toMatchObject({ access: true, premium: { me: false, partner: true }, partner: { name: null } });
    expect((await status(b)).partner).toMatchObject({ name: null });
    expect((await status(b)).code).not.toBe(code);                                // spent: the owner has a new one
    await premium(c);
    expect((await link(c, code).expect(404)).body.message).toMatch(/No one has this code/);
    expect((await link(c, (await status(a)).code).expect(409)).body.message).toMatch(/already connected/);
    expect((await link(a, (await status(c)).code).expect(409)).body.message).toMatch(/already connected/);
    await link(c, (await status(c)).code).expect(400);                             // own code
    await link(c, 'NOT-A-CODE!').expect(400);
    await link(c, 'IIII-0000').expect(400);                                       // look-alike characters are never in a code
  });

  it('shows the partner’s closet pieces, and nothing else of theirs', async () => {
    const { a, b } = await couple();
    const stranger = await newUser(t.app);
    const piece = await addItem(b, { r: 30, g: 40, b: 120 });
    expect(piece.processedAssetId).toBeTruthy();
    const closet = (await t.http().get('/v1/couple/closet').set(auth(a.token)).expect(200)).body;
    expect(closet.map((x: { id: string }) => x.id)).toEqual([piece.id]);
    expect(Object.keys(closet[0]).sort()).toEqual(['brand', 'category', 'colors', 'frontAssetId', 'id', 'name', 'originalAssetId', 'processedAssetId', 'status']);
    await t.http().get(`/v1/assets/${piece.originalAssetId}/content`).set(auth(a.token)).expect(200);
    await t.http().get(`/v1/assets/${piece.processedAssetId}/content?w=320`).set(auth(a.token)).expect(200);

    // a body photo, a try-on picture and a stray garment picture of the partner stay private
    const body = (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(b.token)).attach('file', await testJpeg({ r: 90, g: 60, b: 50 }), 'p.jpg').expect(201)).body;
    const assets = t.app.get(AssetsService);
    const img = await testJpeg({ r: 10, g: 200, b: 10 });
    const result = await assets.storeSanitized(b.id, 'TRYON_RESULT', img, 'image/jpeg', 64, 96);
    const stray = await assets.storeSanitized(b.id, 'GARMENT_PROCESSED', await testJpeg({ r: 11, g: 201, b: 11 }), 'image/jpeg', 64, 96);
    for (const id of [body.id, result.id, stray.id]) await t.http().get(`/v1/assets/${id}/content`).set(auth(a.token)).expect(404);
    await t.http().get(`/v1/assets/${body.id}/content`).set(auth(b.token)).expect(200);   // the owner still can
    // someone who is not the partner sees nothing
    await t.http().get(`/v1/assets/${piece.originalAssetId}/content`).set(auth(stranger.token)).expect(404);
    await t.http().get('/v1/couple/closet').set(auth(stranger.token)).expect(409);
    // listing assets stays owner-only
    const mine = (await t.http().get('/v1/assets').set(auth(a.token)).expect(200)).body;
    expect(mine.some((x: { id: string }) => [piece.originalAssetId, body.id].includes(x.id))).toBe(false);

    // after disconnecting, the closet is closed again
    await t.http().delete('/v1/couple').set(auth(b.token)).expect(204);
    await t.http().get(`/v1/assets/${piece.originalAssetId}/content`).set(auth(a.token)).expect(404);
    await t.http().get('/v1/couple/closet').set(auth(a.token)).expect(409);
    expect((await status(a)).partner).toBeNull();
  });

  it('a suggestion is made from the partner’s pieces and becomes their outfit when kept', async () => {
    const { a, b } = await couple();
    const b1 = await addItem(b, { r: 200, g: 200, b: 200 }), b2 = await addItem(b, { r: 20, g: 20, b: 20 });
    const a1 = await addItem(a, { r: 30, g: 40, b: 120 });

    // only the partner's pieces can be suggested; only your own can be "worn with it"
    await t.http().post('/v1/couple/suggestions').set(auth(a.token)).send({ itemIds: [a1.id] }).expect(400);
    await t.http().post('/v1/couple/suggestions').set(auth(a.token)).send({ itemIds: [b1.id], withItemIds: [b2.id] }).expect(400);
    await t.http().post('/v1/couple/suggestions').set(auth(a.token)).send({ itemIds: [b1.id, b1.id] }).expect(400);

    const s1 = (await t.http().post('/v1/couple/suggestions').set(auth(a.token))
      .send({ itemIds: [b1.id, b2.id], name: 'Dinner on Friday', occasion: 'dinner', note: 'The black one suits you' }).expect(201)).body;
    expect(s1).toMatchObject({ status: 'PENDING', name: 'Dinner on Friday', outfitId: null });
    expect((await status(b)).pending).toBe(1);
    const inbox = (await t.http().get('/v1/couple/suggestions').set(auth(b.token)).expect(200)).body;
    expect(inbox.sent).toEqual([]);
    expect(inbox.received[0]).toMatchObject({ id: s1.id, note: 'The black one suits you', occasion: 'dinner', withPieces: [] });
    expect(inbox.received[0].pieces.map((p: { id: string }) => p.id)).toEqual([b1.id, b2.id]);
    expect((await t.http().get('/v1/couple/suggestions').set(auth(a.token)).expect(200)).body.sent[0].id).toBe(s1.id);

    // only the recipient answers, and only the sender takes back
    await t.http().post(`/v1/couple/suggestions/${s1.id}/accept`).set(auth(a.token)).expect(404);
    await t.http().delete(`/v1/couple/suggestions/${s1.id}`).set(auth(b.token)).expect(404);
    const kept = (await t.http().post(`/v1/couple/suggestions/${s1.id}/accept`).set(auth(b.token)).expect(200)).body;
    expect((await t.http().post(`/v1/couple/suggestions/${s1.id}/accept`).set(auth(b.token)).expect(200)).body).toEqual(kept); // double tap
    const outfit = (await t.http().get(`/v1/outfits/${kept.outfitId}`).set(auth(b.token)).expect(200)).body;
    expect(outfit).toMatchObject({ name: 'Dinner on Friday', occasion: 'dinner', source: 'PARTNER', notes: 'The black one suits you' });
    expect(outfit.items.map((x: { wardrobeItemId: string }) => x.wardrobeItemId)).toEqual([b1.id, b2.id]);
    await t.http().get(`/v1/outfits/${kept.outfitId}`).set(auth(a.token)).expect(404);   // it is b's outfit, not a's
    expect((await status(b)).pending).toBe(0);
    await t.http().post(`/v1/couple/suggestions/${s1.id}/decline`).set(auth(b.token)).expect(409);

    // declined, then it cannot be kept; a waiting one can be taken back
    const s2 = (await t.http().post('/v1/couple/suggestions').set(auth(a.token)).send({ itemIds: [b2.id] }).expect(201)).body;
    expect(s2.name).toBe('A look for you');
    await t.http().post(`/v1/couple/suggestions/${s2.id}/decline`).set(auth(b.token)).expect(200);
    await t.http().post(`/v1/couple/suggestions/${s2.id}/accept`).set(auth(b.token)).expect(409);
    const s3 = (await t.http().post('/v1/couple/suggestions').set(auth(a.token)).send({ itemIds: [b1.id] }).expect(201)).body;
    await t.http().delete(`/v1/couple/suggestions/${s3.id}`).set(auth(a.token)).expect(204);
    const after = (await t.http().get('/v1/couple/suggestions').set(auth(b.token)).expect(200)).body;
    expect(after.received.map((x: { id: string; status: string }) => [x.id, x.status])).toEqual([[s2.id, 'DECLINED'], [s1.id, 'ACCEPTED']]);

    // a matching look: the partner sees what the sender will wear, and the sender keeps their half
    const m = (await t.http().post('/v1/couple/suggestions').set(auth(a.token))
      .send({ itemIds: [b1.id], withItemIds: [a1.id], saveMine: true, occasion: 'weekend' }).expect(201)).body;
    expect(m.name).toBe('Matching look');
    const mine = (await t.http().get(`/v1/outfits/${m.outfitId}`).set(auth(a.token)).expect(200)).body;
    expect(mine.items.map((x: { wardrobeItemId: string }) => x.wardrobeItemId)).toEqual([a1.id]);
    const got = (await t.http().get('/v1/couple/suggestions').set(auth(b.token)).expect(200)).body.received[0];
    expect(got.withPieces.map((p: { id: string }) => p.id)).toEqual([a1.id]);
    await t.http().get(`/v1/assets/${got.withPieces[0].processedAssetId}/content`).set(auth(b.token)).expect(200);

    // a piece deleted after it was suggested is left out of the outfit
    const s4 = (await t.http().post('/v1/couple/suggestions').set(auth(a.token)).send({ itemIds: [b1.id, b2.id] }).expect(201)).body;
    await t.http().delete(`/v1/wardrobe/items/${b2.id}`).set(auth(b.token)).expect(204);
    const k4 = (await t.http().post(`/v1/couple/suggestions/${s4.id}/accept`).set(auth(b.token)).expect(200)).body;
    const o4 = (await t.http().get(`/v1/outfits/${k4.outfitId}`).set(auth(b.token)).expect(200)).body;
    expect(o4.items.map((x: { wardrobeItemId: string }) => x.wardrobeItemId)).toEqual([b1.id]);
  });

  it('makes looks for both from the two closets', async () => {
    const { a, b } = await couple();
    await addItem(a, { r: 30, g: 40, b: 120 }, { categorySlug: 'tops', colors: ['navy'], name: 'SCENARIO navy shirt' });
    await addItem(a, { r: 220, g: 200, b: 160 }, { categorySlug: 'bottoms', colors: ['beige'], name: 'SCENARIO chinos' });
    await addItem(b, { r: 30, g: 40, b: 120 }, { categorySlug: 'tops', colors: ['navy'], name: 'SCENARIO navy blouse' });
    await addItem(b, { r: 240, g: 240, b: 240 }, { categorySlug: 'bottoms', colors: ['white'], name: 'SCENARIO white skirt' });
    const mineIds = new Set((await t.http().get('/v1/wardrobe/items').set(auth(a.token)).expect(200)).body.map((i: { id: string }) => i.id));
    const theirIds = new Set((await t.http().get('/v1/wardrobe/items').set(auth(b.token)).expect(200)).body.map((i: { id: string }) => i.id));

    const r = (await t.http().post('/v1/couple/looks').set(auth(a.token)).send({ mode: 'matching', occasion: 'dinner' }).expect(200)).body;
    expect(r).toMatchObject({ mode: 'matching', missing: [] });
    expect(r.looks[0].shared).toEqual(['navy']);
    expect(r.looks[0].reason).toBe('Both in navy');
    expect(r.looks[0].mine.every((id: string) => mineIds.has(id))).toBe(true);
    expect(r.looks[0].theirs.every((id: string) => theirIds.has(id))).toBe(true);
    const c = (await t.http().post('/v1/couple/looks').set(auth(b.token)).send({ mode: 'coordinated' }).expect(200)).body;
    expect(c.looks[0].mine.every((id: string) => theirIds.has(id))).toBe(true);    // from b's side, "mine" is b's closet

    const lonely = await newUser(t.app);
    await premium(lonely);
    await t.http().post('/v1/couple/looks').set(auth(lonely.token)).send({ mode: 'matching' }).expect(409);
    const { a: a2 } = await couple();
    expect((await t.http().post('/v1/couple/looks').set(auth(a2.token)).send({}).expect(200)).body).toMatchObject({ looks: [], missing: ['mine', 'theirs'] });
  });

  it('when premium ends, couple features stop but disconnecting always works', async () => {
    const { a, b } = await couple();
    await t.db.userEntitlement.updateMany({ where: { userId: b.id, plan: { code: 'founder' } }, data: { endsAt: new Date(Date.now() - 1000) } });
    expect(await status(a)).toMatchObject({ access: false, premium: { me: false, partner: false } });
    for (const [m, p] of [['get', '/v1/couple/closet'], ['get', '/v1/couple/suggestions'], ['post', '/v1/couple/looks']] as const)
      expect((await t.http()[m](p).set(auth(a.token)).send({}).expect(402)).body.premium).toBe(true);
    await t.http().delete('/v1/couple').set(auth(a.token)).expect(204);
    expect((await status(b)).partner).toBeNull();
  });

  it('deleting an account disconnects the partner', async () => {
    const { a, b } = await couple();
    await t.http().post('/v1/couple/suggestions').set(auth(b.token)).send({ itemIds: [(await addItem(a, { r: 1, g: 2, b: 3 })).id] }).expect(201);
    await t.http().delete('/v1/me').set(auth(a.token)).send({ password: 'correct horse battery', confirm: 'DELETE' }).expect(200);
    expect((await status(b)).partner).toBeNull();
    expect(await t.db.partnerSuggestion.count({ where: { OR: [{ fromUserId: a.id }, { toUserId: a.id }] } })).toBe(0);
    const c = await newUser(t.app);
    await link(c, (await status(b)).code).expect(200);                              // free to connect again
  });

  it('limits code attempts', async () => {
    process.env.COUPLE_LINK_LIMIT_PER_MIN = '3'; resetEnvForTests();
    try {
      const a = await newUser(t.app);
      const codes = [];
      for (let i = 0; i < 6; i++) codes.push((await link(a, 'ZZZZ-ZZZZ')).status);
      expect(codes).toContain(429);
    } finally {
      process.env.COUPLE_LINK_LIMIT_PER_MIN = '1000'; resetEnvForTests();
    }
  });
});
