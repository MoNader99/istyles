import { PIPELINE_SINCE, TodayService } from './today.service.js';

const DAY = 20_445; // an arbitrary UTC day number
const at = (day: number) => day * 86_400_000 + 3_600_000;

function fake(outfits: { id: string; isFavorite: boolean; items: { wardrobeItemId: string }[] }[], opts: { photo?: boolean; existing?: boolean; mock?: boolean } = {}) {
  const requests: unknown[] = [];
  const seen: (Date | undefined)[] = [];
  const db = {
    outfit: {
      // the real query orders by createdAt desc: the fixture is listed newest first already
      findMany: async (q: { distinct?: string[] }) => (q.distinct ? [{ userId: 'u1' }] : outfits),
    },
    asset: { findFirst: async () => (opts.photo === false ? null : { id: 'photo-new' }) },
    tryOnRequest: {
      findFirst: async (q: { where: { createdAt?: { gte: Date } } }) => {
        seen.push(q.where.createdAt?.gte);
        return opts.existing || requests.length ? { id: 'tr1', status: 'PENDING', results: [] } : null;
      },
    },
  };
  const tryon = {
    request: async (_u: string, b: unknown) => {
      requests.push(b);
      return { requestId: 'tr1', jobId: 'job1', deduplicated: false };
    },
  };
  const ai = { meta: { isMock: !!opts.mock } };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { svc: new TodayService(db as any, tryon as any, ai as any), requests, seen };
}

const looks = [
  { id: 'newest', isFavorite: false, items: [{ wardrobeItemId: 'a' }] },
  { id: 'fav-new', isFavorite: true, items: [{ wardrobeItemId: 'b' }, { wardrobeItemId: 'c' }] },
  { id: 'old', isFavorite: false, items: [{ wardrobeItemId: 'd' }] },
  { id: 'fav-old', isFavorite: true, items: [{ wardrobeItemId: 'e' }] },
];

describe('TodayService', () => {
  it('picks the look like the app: favourites first (newest first within), rotating by UTC day', async () => {
    const { svc } = fake(looks);
    const order = ['fav-new', 'fav-old', 'newest', 'old'];
    for (let k = 0; k < 8; k++) {
      const t = await svc.today('u1', at(DAY + k));
      expect(t.outfit?.id).toBe(order[(DAY + k) % 4]);
    }
  });

  it('pre-renders once on the newest photo with a per-day idempotency key', async () => {
    const { svc, requests } = fake(looks);
    const r = await svc.prerender('u1', at(DAY));
    const look = order(DAY);
    expect(r.started).toBe(true);
    expect(requests).toEqual([{
      personAssetId: 'photo-new', garmentItemIds: looks.find((l) => l.id === look)!.items.map((i) => i.wardrobeItemId),
      outfitId: look, idempotencyKey: `today:${DAY}:${look}:photo-new:${PIPELINE_SINCE.getTime()}`,
    }]);
    const again = await svc.prerender('u1', at(DAY));
    expect(again.started).toBe(false);
    expect(requests).toHaveLength(1);
  });

  it('only counts renders made with the current pipeline (older ones are re-rendered)', async () => {
    const { svc, seen } = fake(looks);
    await svc.today('u1', at(DAY));
    expect(seen[0]).toEqual(PIPELINE_SINCE);
    expect(PIPELINE_SINCE.toISOString()).toBe('2026-12-23T12:08:00.000Z');
  });

  it('does not render when already rendered, in mock mode, or without a photo', async () => {
    expect((await fake(looks, { existing: true }).svc.prerender('u1', at(DAY))).started).toBe(false);
    const mock = fake(looks, { mock: true });
    expect((await mock.svc.prerender('u1', at(DAY))).started).toBe(false);
    expect(mock.requests).toHaveLength(0);
    await expect(fake(looks, { photo: false }).svc.prerender('u1', at(DAY))).rejects.toThrow('try-on photo');
    await expect(fake([]).svc.prerender('u1', at(DAY))).rejects.toThrow('outfit');
  });
});

function order(day: number) {
  return ['fav-new', 'fav-old', 'newest', 'old'][day % 4];
}
