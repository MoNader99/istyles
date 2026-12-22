import sharp from 'sharp';
import { bootTestApp, newUser, resetDb, testJpeg } from './helpers.js';

describe('auth + private assets', () => {
  let t: Awaited<ReturnType<typeof bootTestApp>>;
  beforeAll(async () => {
    t = await bootTestApp();
    await resetDb(t.db);
  });
  afterAll(() => t.app.close());

  it('rejects unauthenticated access', async () => {
    await t.http().get('/v1/assets').expect(401);
    await t.http().get('/v1/assets').set('Authorization', 'Bearer garbage').expect(401);
  });

  it('register validates input and blocks duplicates', async () => {
    await t.http().post('/v1/auth/register').send({ email: 'nope', password: 'short' }).expect(400);
    const u = await newUser(t.app);
    await t.http().post('/v1/auth/register').send({ email: u.email.toUpperCase(), password: 'correct horse battery' }).expect(409);
  });

  it('login works; wrong password does not; logout revokes the token', async () => {
    const u = await newUser(t.app);
    await t.http().post('/v1/auth/login').send({ email: u.email, password: 'wrong password!!' }).expect(401);
    const r = await t.http().post('/v1/auth/login').send({ email: u.email, password: 'correct horse battery' }).expect(200);
    const tok = r.body.token;
    await t.http().get('/v1/assets').set('Authorization', `Bearer ${tok}`).expect(200);
    await t.http().post('/v1/auth/logout').set('Authorization', `Bearer ${tok}`).expect(204);
    await t.http().get('/v1/assets').set('Authorization', `Bearer ${tok}`).expect(401);
    const stored = await t.db.session.findMany({ where: { userId: u.id } });
    expect(stored.every((s) => s.tokenHash !== tok)).toBe(true); // raw token never stored
  });

  it('strips metadata, encrypts at rest, and isolates users', async () => {
    const a = await newUser(t.app);
    const b = await newUser(t.app);
    const jpeg = await testJpeg();
    expect(jpeg.includes('SCENARIO-EXIF-MARKER')).toBe(true);
    const up = await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON')
      .set('Authorization', `Bearer ${a.token}`).attach('file', jpeg, 'x.jpg').expect(201);
    const id = up.body.id;

    const got = await t.http().get(`/v1/assets/${id}/content`).set('Authorization', `Bearer ${a.token}`)
      .buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); })
      .expect(200);
    const body = got.body as Buffer;
    expect(body.includes('SCENARIO-EXIF-MARKER')).toBe(false);
    expect((await sharp(body).metadata()).exif).toBeUndefined();

    // on-disk bytes are ciphertext (not a JPEG)
    const row = await t.db.asset.findUniqueOrThrow({ where: { id } });
    const { readFile } = await import('node:fs/promises');
    const disk = await readFile(`${process.env.STORAGE_DIR}/${row.storageKey}`);
    expect(disk.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false);

    // user B cannot read, list or delete A's asset
    await t.http().get(`/v1/assets/${id}/content`).set('Authorization', `Bearer ${b.token}`).expect(404);
    await t.http().delete(`/v1/assets/${id}`).set('Authorization', `Bearer ${b.token}`).expect(404);
    const listB = await t.http().get('/v1/assets').set('Authorization', `Bearer ${b.token}`).expect(200);
    expect(listB.body).toHaveLength(0);

    // deleted asset is unrecoverable
    await t.http().delete(`/v1/assets/${id}`).set('Authorization', `Bearer ${a.token}`).expect(204);
    await t.http().get(`/v1/assets/${id}/content`).set('Authorization', `Bearer ${a.token}`).expect(404);
    await expect(readFile(`${process.env.STORAGE_DIR}/${row.storageKey}`)).rejects.toThrow();
    const after = await t.db.asset.findUniqueOrThrow({ where: { id } });
    expect(after.wrappedKey.length).toBe(0);
  });

  it('rejects non-images and spoofed content types', async () => {
    const a = await newUser(t.app);
    await t.http().post('/v1/assets?kind=GARMENT_ORIGINAL').set('Authorization', `Bearer ${a.token}`)
      .attach('file', Buffer.from('<?php echo 1; ?>'), { filename: 'evil.jpg', contentType: 'image/jpeg' }).expect(400);
    await t.http().post('/v1/assets?kind=TRYON_RESULT').set('Authorization', `Bearer ${a.token}`)
      .attach('file', await testJpeg(), 'x.jpg').expect(400); // clients cannot forge results
  });
});
