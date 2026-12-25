import { bootTestApp, newUser, resetDb } from './helpers.js';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
type U = Awaited<ReturnType<typeof newUser>>;
type Look = { itemIds: string[]; reason: string };
type Feed = {
  day: number; season: string; partner: { name: string | null } | null;
  sections: { id: string; title: string; looks: Look[]; pairs?: { mine: Look; theirs: Look; reason: string }[] }[];
  pieces: Record<string, { id: string; name: string; mine: boolean; category: { slug: string } | null; processedAssetId: string | null; originalAssetId: string | null }>;
};

/** Today's feed: fictional SCENARIO closets only. */
describe('GET /v1/today/feed', () => {
  let t: Awaited<ReturnType<typeof bootTestApp>>;

  beforeAll(async () => {
    t = await bootTestApp();
    await resetDb(t.db);
  });
  afterAll(async () => { await t.app.close(); });

  const seed = async (u: U, rows: [string, string, string[]][]) => {
    const cats = new Map((await t.db.garmentCategory.findMany()).map((c) => [c.slug, c.id]));
    const out: Record<string, string> = {};
    for (const [name, slug, colors] of rows) {
      const i = await t.db.wardrobeItem.create({ data: { userId: u.id, name, categoryId: cats.get(slug), colors, status: 'READY' } });
      out[name] = i.id;
    }
    return out;
  };
  const closetA: [string, string, string[]][] = [
    ['SCENARIO navy oxford shirt', 'tops', ['navy']], ['SCENARIO white tee', 'tops', ['white']], ['SCENARIO cream blouse', 'tops', ['cream']],
    ['SCENARIO beige chinos', 'bottoms', ['beige']], ['SCENARIO dark navy jeans', 'bottoms', ['dark navy']], ['SCENARIO black trousers', 'bottoms', ['black']],
    ['SCENARIO camel coat', 'outerwear', ['camel']], ['SCENARIO brown loafers', 'shoes', ['brown']], ['SCENARIO white trainers', 'shoes', ['white']],
    ['SCENARIO tan tote bag', 'bags', ['tan']], ['SCENARIO silk scarf', 'accessories', ['red']],
  ];
  const closetB: [string, string, string[]][] = [
    ['SCENARIO navy blue knit', 'tops', ['navy blue']], ['SCENARIO white trousers', 'bottoms', ['white']],
    ['SCENARIO beige skirt', 'bottoms', ['beige']], ['SCENARIO black boots', 'shoes', ['black']],
  ];
  const feed = async (u: U) => (await t.http().get('/v1/today/feed').set(auth(u.token)).expect(200)).body as Feed;
  const looksOf = (f: Feed) => f.sections.flatMap((s) => [...s.looks, ...(s.pairs ?? []).flatMap((p) => [p.mine, p.theirs])]);
  const premium = async (u: U) => {
    const plan = await t.db.subscriptionPlan.findUniqueOrThrow({ where: { code: 'founder' } });
    await t.db.userEntitlement.create({ data: { userId: u.id, planId: plan.id, startsAt: new Date() } });
  };

  it('needs sign-in', async () => {
    await t.http().get('/v1/today/feed').expect(401);
  });

  it('is empty for an empty closet', async () => {
    const u = await newUser(t.app);
    const f = await feed(u);
    expect(f.sections).toEqual([]);
    expect(f.pieces).toEqual({});
    expect(f.partner).toBeNull();
  });

  it('fills Today with looks from the user’s own pieces, with a card for each piece and nothing of anyone else’s', async () => {
    const a = await newUser(t.app), stranger = await newUser(t.app);
    const ids = await seed(a, closetA);
    const theirs = await seed(stranger, closetB);
    const f = await feed(a);
    expect(f.sections.map((s) => s.id)).toEqual(expect.arrayContaining(['work', 'weekend', 'dinner', 'date', 'new', 'unworn']));
    expect(f.season).toMatch(/^(spring|summer|autumn|winter)$/);
    const mine = new Set(Object.values(ids));
    for (const l of looksOf(f)) {
      expect(l.reason.length).toBeGreaterThan(10);
      for (const id of l.itemIds) {
        expect(mine.has(id)).toBe(true);
        expect(f.pieces[id]).toMatchObject({ id, mine: true });
      }
    }
    expect(looksOf(f).some((l) => l.itemIds.includes(ids['SCENARIO silk scarf']))).toBe(false);   // accessories are not an outfit
    for (const id of Object.values(theirs)) expect(f.pieces[id]).toBeUndefined();
    expect(await feed(a)).toEqual(f);                                                              // the same all day
  });

  it('"Not worn yet" leaves out pieces already in a saved look', async () => {
    const a = await newUser(t.app);
    const ids = await seed(a, closetA);
    const saved = [ids['SCENARIO navy oxford shirt'], ids['SCENARIO beige chinos'], ids['SCENARIO brown loafers']];
    await t.http().post('/v1/outfits').set(auth(a.token)).send({ name: 'SCENARIO saved look', itemIds: saved }).expect(201);
    const unworn = (await feed(a)).sections.find((s) => s.id === 'unworn')!;
    expect(unworn.looks.length).toBeGreaterThan(0);
    for (const l of unworn.looks) expect(l.itemIds.some((id) => !saved.includes(id))).toBe(true);
    expect(unworn.looks.map((l) => l.reason).join(' ')).not.toMatch(/First wear for your navy oxford shirt/);
  });

  it('matches a connected partner only with premium, using their closet pieces', async () => {
    const a = await newUser(t.app), b = await newUser(t.app);
    await seed(a, closetA);
    const bIds = new Set(Object.values(await seed(b, closetB)));
    await premium(b);
    await t.http().put('/v1/me/profile').set(auth(b.token)).send({ displayName: 'Sam Scenario' }).expect(200);
    const code = (await t.http().get('/v1/couple').set(auth(b.token)).expect(200)).body.code as string;
    await t.http().post('/v1/couple/link').set(auth(a.token)).send({ code }).expect(200);

    const f = await feed(a);
    const s = f.sections.find((x) => x.id === 'couple')!;
    expect(s).toBeDefined();
    expect(s.looks).toEqual([]);
    expect(s.pairs!.length).toBeGreaterThan(0);
    for (const p of s.pairs!) {
      expect(p.reason).toMatch(/^(Both in|Matching in) /);
      for (const id of p.theirs.itemIds) { expect(bIds.has(id)).toBe(true); expect(f.pieces[id]).toMatchObject({ mine: false }); }
      for (const id of p.mine.itemIds) expect(f.pieces[id]).toMatchObject({ mine: true });
    }
    expect(s.title).toBe('Matching with Sam');
    expect(f.partner).toEqual({ name: 'Sam Scenario' });

    // premium ends for both: the couple stays connected, the matching looks go
    await t.db.userEntitlement.deleteMany({ where: { userId: b.id } });
    const after = await feed(a);
    expect(after.sections.find((x) => x.id === 'couple')).toBeUndefined();
    expect(after.partner).toBeNull();
    for (const id of bIds) expect(after.pieces[id]).toBeUndefined();
  });
});
