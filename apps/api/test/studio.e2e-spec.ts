import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { bootTestApp, newUser, resetDb, testJpeg } from './helpers.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import { resetEnvForTests } from '../src/config/env.js';

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('studio model photo on upload', () => {
  let t: Awaited<ReturnType<typeof bootTestApp>>;
  let jobs: JobsService;
  let fake: Server;
  const seen: string[] = [];
  let mode: 'ok' | 'none' = 'ok';
  const prevUrl = process.env.LOCAL_AI_URL;

  beforeAll(async () => {
    t = await bootTestApp(); await resetDb(t.db); jobs = t.app.get(JobsService);
    const img = (await testJpeg({ r: 120, g: 120, b: 120 }, 200, 300)).toString('base64');
    fake = createServer((req, res) => {
      let b = ''; req.setEncoding('latin1'); req.on('data', (c) => (b += c)); req.on('end', () => {
        seen.push(`${req.method} ${req.url}\n${b.replace(/[^\x20-\x7e\r\n]/g, '')}`);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(mode === 'ok'
          ? { poses: [{ id: 'front_relaxed', label: 'Straight on', image_b64: img, provider: 'local' },
                      { id: 'hands_in_pockets', label: 'Hands in pockets', image_b64: img, provider: 'local', model: 'flux', check: { identity: { score: 0.9 } } }],
              rejected: [] }
          : { poses: [], rejected: [{ id: 'hands_in_pockets' }, { id: 'front_relaxed' }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    process.env.LOCAL_AI_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`; process.env.STUDIO_MODEL_ON_UPLOAD = 'on'; resetEnvForTests();
  });
  afterAll(async () => {
    process.env.STUDIO_MODEL_ON_UPLOAD = 'off';
    if (prevUrl === undefined) delete process.env.LOCAL_AI_URL; else process.env.LOCAL_AI_URL = prevUrl;
    resetEnvForTests();
    await new Promise((r) => fake.close(r));
    await t.app.close();
  });

  const upload = async (token: string, seed: number) =>
    (await t.http().post('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(token)).attach('file', await testJpeg({ r: seed, g: 50, b: 50 }), 'p.jpg').expect(201)).body;
  const tryonPhotos = async (token: string) =>
    (await t.http().get('/v1/assets?kind=BODY_PHOTO_TRYON').set(auth(token)).expect(200)).body as { id: string; sourceAssetId: string | null }[];

  it('replaces an upload with a checked studio photo, keeps the original hidden, and deletes both together', async () => {
    const a = await newUser(t.app);
    const b = await newUser(t.app);
    const noConsent = await upload(a.token, 10);
    expect(noConsent.studioJobId).toBeNull();                         // no consent: nothing is processed, upload still works
    await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);

    mode = 'ok';
    const up = await upload(a.token, 20);
    expect(typeof up.studioJobId).toBe('string');
    expect(await upload(a.token, 20)).toMatchObject({ id: up.id, studioJobId: up.studioJobId });   // same photo again: same job
    await jobs.tick();
    const job = (await t.http().get(`/v1/jobs/${up.studioJobId}`).set(auth(a.token)).expect(200)).body;
    expect(job.status).toBe('SUCCEEDED');
    const req = seen.at(-1)!;
    expect(req).toMatch(/^POST \/render\/poses/);
    expect(req).toMatch(/name="poses"\r\n\r\nhands_in_pockets\r\n/);              // first choice passed: no fallback render
    expect(req).toMatch(/name="external_consent"\r\n\r\nfalse\r\n/);   // local only without external-AI consent
    expect(job.result).toMatchObject({ originalAssetId: up.id, pose: 'hands_in_pockets', identityScore: 0.9 });
    const studio = job.result.studioAssetId as string;

    const list = await tryonPhotos(a.token);
    expect(list.map((x) => x.id).sort()).toEqual([noConsent.id, studio].sort());   // the upload is no longer a try-on photo
    expect(list.find((x) => x.id === studio)!.sourceAssetId).toBe(up.id);          // marks it AI-generated
    expect(list.find((x) => x.id === noConsent.id)!.sourceAssetId).toBeNull();
    const orig = (await t.http().get('/v1/assets?kind=BODY_PHOTO_ORIGINAL').set(auth(a.token)).expect(200)).body;
    expect(orig.map((x: { id: string }) => x.id)).toEqual([up.id]);
    await t.http().get(`/v1/assets/${studio}/content`).set(auth(b.token)).expect(404);
    await t.http().post('/v1/poses/studio').set(auth(b.token)).send({ personAssetId: noConsent.id }).expect(404);
    await t.http().post('/v1/poses/studio').set(auth(a.token)).send({ personAssetId: studio }).expect(400);   // not an upload

    await t.http().delete(`/v1/assets/${studio}`).set(auth(a.token)).expect(204);
    await t.http().get(`/v1/assets/${up.id}/content`).set(auth(a.token)).expect(404);                        // original shredded too
    expect((await t.http().get('/v1/assets?kind=BODY_PHOTO_ORIGINAL').set(auth(a.token)).expect(200)).body).toEqual([]);
  });

  it('keeps the upload as the try-on photo when no studio photo passes the checks; can be started by hand', async () => {
    const a = await newUser(t.app);
    await t.http().post('/v1/me/consents').set(auth(a.token)).send({ type: 'BODY_PHOTO_PROCESSING_LOCAL', granted: true }).expect(201);
    mode = 'none';
    const up = await upload(a.token, 30);
    const before = seen.length;
    await jobs.tick();
    expect(seen.slice(before).map((x) => /name="poses"\r\n\r\n(\w+)/.exec(x)?.[1])).toEqual(['hands_in_pockets']);   // one request per photo, no automatic second pose
    const job = (await t.http().get(`/v1/jobs/${up.studioJobId}`).set(auth(a.token)).expect(200)).body;
    expect(job.status).toBe('SUCCEEDED');
    expect(job.result).toMatchObject({ studioAssetId: null, originalAssetId: up.id, rejected: ['hands_in_pockets'] });
    expect((await tryonPhotos(a.token)).map((x) => x.id)).toEqual([up.id]);
    // a retry after a finished job is a new attempt with another seed (a finished job is never reused)
    const again = (await t.http().post('/v1/poses/studio').set(auth(a.token)).send({ personAssetId: up.id }).expect(201)).body;
    expect(again.deduplicated).toBe(false);
    expect(again.jobId).not.toBe(up.studioJobId);
    const twice = (await t.http().post('/v1/poses/studio').set(auth(a.token)).send({ personAssetId: up.id }).expect(201)).body;
    expect(twice).toEqual({ jobId: again.jobId, deduplicated: true });                  // while it is queued: the same
    const n = seen.length;
    await jobs.tick();
    expect(seen.slice(n).map((x) => /name="seed"\r\n\r\n(\d+)/.exec(x)?.[1])).toEqual(['8']);   // attempt 1, one request
  });
});
