import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { bootTestApp, newUser, resetDb, testJpeg } from './helpers.js';
import { resetEnvForTests } from '../src/config/env.js';
import { dressRules, rulesJson } from '../src/profile/dress-rules.js';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const until = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 50 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 50)); };

describe('try-on dress rules', () => {
  let t: Awaited<ReturnType<typeof bootTestApp>>;
  let fake: Server;
  const seen: string[] = [];
  let hint: Record<string, unknown> = { available: true, hijab: true, base_layer: 'bra_briefs' };
  const prevUrl = process.env.LOCAL_AI_URL;

  beforeAll(async () => {
    t = await bootTestApp(); await resetDb(t.db);
    fake = createServer((req, res) => {
      req.resume(); req.on('end', () => {
        seen.push(`${req.method} ${req.url}`);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(hint));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    process.env.LOCAL_AI_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`; process.env.DRESS_HINTS_ON_UPLOAD = 'on'; resetEnvForTests();
  });
  afterAll(async () => {
    process.env.DRESS_HINTS_ON_UPLOAD = 'off';
    if (prevUrl === undefined) delete process.env.LOCAL_AI_URL; else process.env.LOCAL_AI_URL = prevUrl;
    resetEnvForTests();
    await new Promise((r) => fake.close(r));
    await t.app.close();
  });

  it('suggests the rules from the photo (consent only), and the profile choice wins over the suggestion', async () => {
    const a = await newUser(t.app);
    const up = async (c: number) => t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).attach('file', await testJpeg({ r: c, g: 60, b: 60 }), 'p.jpg').expect(201);

    await up(30);                                                          // no consent: the photo is not sent anywhere
    await new Promise((r) => setTimeout(r, 200));
    expect(seen).toEqual([]);
    expect(await dressRules(t.db, a.id)).toEqual({ baseLayer: '', hijab: false, child: false });

    await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);
    const photo = (await up(40)).body.id;
    await until(async () => !!(await t.db.profile.findUnique({ where: { userId: a.id } }))?.styleHints);
    expect(seen).toEqual(['POST /render/style-hints']);
    const me = (await t.http().get('/v1/me').set(auth(a.token)).expect(200)).body;
    expect(me.profile).toMatchObject({ baseLayer: null, hijab: null, styleHints: { hijab: true, baseLayer: 'bra_briefs', assetId: photo } });
    expect(await dressRules(t.db, a.id)).toEqual({ baseLayer: 'bra_briefs', hijab: true, child: false });   // unconfirmed: the suggestion applies

    await t.http().put('/v1/me/profile').set(auth(a.token)).send({ hijab: false, baseLayer: 'boxers' }).expect(200);
    expect(await dressRules(t.db, a.id)).toEqual({ baseLayer: 'boxers', hijab: false, child: false });      // confirmed: the user's choice
    await t.http().put('/v1/me/profile').set(auth(a.token)).send({ baseLayer: 'none' }).expect(400);
    await t.http().put('/v1/me/profile').set(auth(a.token)).send({ hijab: 'yes' }).expect(400);
    await t.http().put('/v1/me/profile').set(auth(a.token)).send({ hijab: null, baseLayer: null }).expect(200);
    expect(await dressRules(t.db, a.id)).toEqual({ baseLayer: 'bra_briefs', hijab: true, child: false });   // cleared: back to the suggestion

    hint = { available: false };                                           // model offline: the old suggestion is kept
    await up(50);
    await until(async () => seen.length === 2);
    await new Promise((r) => setTimeout(r, 100));
    expect((await t.db.profile.findUnique({ where: { userId: a.id } }))?.styleHints).toMatchObject({ assetId: photo });

    const b = await newUser(t.app);                                        // another user sees none of it
    expect(await dressRules(t.db, b.id)).toEqual({ baseLayer: '', hijab: false, child: false });
  });

  it("a child's profile: suggested from the photo it applies at once, the parent's choice wins, and it is sent as a rule", async () => {
    const a = await newUser(t.app);
    await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);
    hint = { available: true, hijab: false, base_layer: 'boxers', child: true };
    await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).attach('file', await testJpeg({ r: 70, g: 60, b: 60 }), 'p.jpg').expect(201);
    await until(async () => !!(await t.db.profile.findUnique({ where: { userId: a.id } }))?.styleHints);
    expect(await dressRules(t.db, a.id)).toEqual({ baseLayer: 'boxers', hijab: false, child: true });   // fully dressed is the safe side
    expect(rulesJson(await dressRules(t.db, a.id))).toBe('{"base_layer":"boxers","hijab":false,"child":true}');
    await t.http().put('/v1/me/profile').set(auth(a.token)).send({ child: false }).expect(200);
    expect((await dressRules(t.db, a.id)).child).toBe(false);
    await t.http().put('/v1/me/profile').set(auth(a.token)).send({ child: 'no' }).expect(400);
    await t.http().put('/v1/me/profile').set(auth(a.token)).send({ child: true }).expect(200);
    expect((await t.http().get('/v1/me').set(auth(a.token)).expect(200)).body.profile.child).toBe(true);
  });
});
