import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { bootTestApp, newUser, resetDb, testJpeg } from './helpers.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import { resetEnvForTests } from '../src/config/env.js';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('pose suggestions', () => {
  let t: Awaited<ReturnType<typeof bootTestApp>>;
  let jobs: JobsService;
  let fake: Server;
  const seen: string[] = [];
  const prevUrl = process.env.LOCAL_AI_URL;

  beforeAll(async () => {
    t = await bootTestApp(); await resetDb(t.db); jobs = t.app.get(JobsService);
    const img = (await testJpeg({ r: 90, g: 60, b: 40 }, 200, 300)).toString('base64');
    fake = createServer((req, res) => {
      let b = ''; req.setEncoding('latin1'); req.on('data', (c) => (b += c)); req.on('end', () => {
        seen.push(`${req.method} ${req.url}\n${b.replace(/[^\x20-\x7e\r\n]/g, '')}`);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          poses: [
            { id: 'three_quarter', label: 'Three-quarter turn', image_b64: img, provider: 'local', model: 'local', check: { identity: { score: 0.87 } } },
            { id: 'walking', label: 'Mid-step', image_b64: Buffer.from('not an image').toString('base64'), provider: 'local' },
            { id: 'backflip', label: 'Invented', image_b64: img },
          ],
          rejected: [{ id: 'front_relaxed', label: 'Straight on' }],
        }));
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

  it('needs consent, stores checked suggestions apart from try-on photos, keeps and discards them, owner only', async () => {
    const a = await newUser(t.app);
    const b = await newUser(t.app);
    const person = (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).attach('file', await testJpeg(), 'p.jpg').expect(201)).body.id;
    const denied = await t.http().post('/v1/poses').set(auth(a.token)).send({ personAssetId: person }).expect(403);
    expect(denied.body.consentType).toBe('BODY_PHOTO_PROCESSING_LOCAL');
    await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);
    await t.http().post('/v1/poses').set(auth(b.token)).send({ personAssetId: person }).expect(404);          // not b's photo
    await t.http().post('/v1/poses').set(auth(a.token)).send({ personAssetId: person, poses: ['backflip'] }).expect(400);

    const { jobId } = (await t.http().post('/v1/poses').set(auth(a.token)).send({ personAssetId: person, poses: ['three_quarter', 'walking', 'front_relaxed'] }).expect(201)).body;
    await jobs.tick();
    const job = (await t.http().get(`/v1/jobs/${jobId}`).set(auth(a.token)).expect(200)).body;
    expect(job.status).toBe('SUCCEEDED');
    expect(seen[0]).toMatch(/^POST \/render\/poses/);
    expect(seen[0]).toMatch(/name="external_consent"\r\n\r\nfalse\r\n/);                                   // no external consent
    expect(seen[0]).toMatch(/name="poses"\r\n\r\nthree_quarter,walking,front_relaxed\r\n/);
    const sug = job.result.suggestions;
    expect(sug).toHaveLength(1);                                    // the broken image and the unknown pose are dropped
    expect(sug[0]).toMatchObject({ pose: 'three_quarter', label: 'Three-quarter turn', identityScore: 0.87 });
    expect(job.result.notPossible).toEqual([{ pose: 'front_relaxed', label: 'Straight on' }]);

    const tryonPhotos = async () => ((await t.http().get('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).expect(200)).body as { id: string }[]).map((x) => x.id);
    expect(await tryonPhotos()).toEqual([person]);                  // suggestions are not try-on photos until kept
    await t.http().get(`/v1/assets/${sug[0].assetId}/content`).set(auth(a.token)).expect(200);
    await t.http().get(`/v1/assets/${sug[0].assetId}/content`).set(auth(b.token)).expect(404);
    await t.http().post(`/v1/poses/${sug[0].assetId}/keep`).set(auth(b.token)).expect(404);
    await t.http().post(`/v1/poses/${person}/keep`).set(auth(a.token)).expect(400);                         // not a suggestion
    const kept = (await t.http().post(`/v1/poses/${sug[0].assetId}/keep`).set(auth(a.token)).expect(200)).body;
    expect(kept).toEqual({ id: sug[0].assetId, kind: 'BODY_PHOTO_TRYON' });
    expect((await tryonPhotos()).sort()).toEqual([person, sug[0].assetId].sort());

    // a second run; its suggestion is discarded with the ordinary delete
    const again = (await t.http().post('/v1/poses').set(auth(a.token)).send({ personAssetId: person, idempotencyKey: 'pose-run-two' }).expect(201)).body;
    await jobs.tick();
    const s2 = (await t.http().get(`/v1/jobs/${again.jobId}`).set(auth(a.token)).expect(200)).body.result.suggestions;
    expect(seen[1]).not.toMatch(/name="poses"/);                    // default set chosen by the AI service
    await t.http().delete(`/v1/assets/${s2[0].assetId}`).set(auth(a.token)).expect(204);
    await t.http().get(`/v1/assets/${s2[0].assetId}/content`).set(auth(a.token)).expect(404);
  });

  it('sends the photo for external AI only when the user consented to it', async () => {
    const a = await newUser(t.app);
    for (const type of ['BODY_PHOTO_PROCESSING_LOCAL', 'BODY_PHOTO_EXTERNAL_AI'])
      await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type, granted: true }).expect(201);
    const person = (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(a.token)).attach('file', await testJpeg({ r: 1, g: 2, b: 3 }), 'p.jpg').expect(201)).body.id;
    await t.http().post('/v1/poses').set(auth(a.token)).send({ personAssetId: person }).expect(201);
    await jobs.tick();
    expect(seen.at(-1)).toMatch(/name="external_consent"\r\n\r\ntrue\r\n/);
  });
});
