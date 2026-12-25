import { BadRequestException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AssetsService } from '../assets/assets.service.js';
import { JobsService, PermanentJobError } from '../jobs/jobs.service.js';
import { AI_PROVIDER, type AiProvider } from '../ai/provider.js';
import { FetchBlockedError, UrlRejectedError, robotsAllows, safeFetch, validateUrl } from './safe-fetch.js';
import { guessCategory, parseProductHtml } from './product-parser.js';
import { env } from '../config/env.js';
import { sanitizeImage } from '../assets/image-sanitizer.js';
import type { Prisma } from '../../generated/prisma/client.js';

export interface ItemInput {
  name?: string;
  brand?: string | null;
  categorySlug?: string | null;
  colors?: string[];
  pattern?: string | null;
  attributes?: Record<string, string>;
}

@Injectable()
export class WardrobeService implements OnModuleInit {
  constructor(
    private readonly db: PrismaService,
    private readonly assets: AssetsService,
    private readonly jobs: JobsService,
    @Inject(AI_PROVIDER) private readonly ai: AiProvider,
  ) {}

  onModuleInit() {
    this.jobs.register('GARMENT_PROCESS', (job, signal) => this.processGarment(job.userId, (job.payload as { itemId: string }).itemId, signal));
    this.jobs.onFailure.set('GARMENT_PROCESS', async (tx, job) => {
      await tx.wardrobeItem.updateMany({ where: { id: (job.payload as { itemId: string }).itemId, userId: job.userId }, data: { status: 'FAILED' } });
    });
  }

  private async categoryId(slug?: string | null) {
    if (!slug) return null;
    const c = await this.db.garmentCategory.findUnique({ where: { slug } });
    if (!c) throw new BadRequestException(`Unknown category: ${slug}`);
    return c.id;
  }

  /** Create from an uploaded GARMENT_ORIGINAL asset (camera, gallery, screenshot, product image). */
  async createFromAsset(userId: string, assetId: string, input: ItemInput, extra: Partial<Prisma.WardrobeItemUncheckedCreateInput> = {}) {
    const asset = await this.assets.getOwned(userId, assetId);
    if (asset.kind !== 'GARMENT_ORIGINAL') throw new BadRequestException('Asset must be a GARMENT_ORIGINAL upload');
    const item = await this.db.wardrobeItem.create({
      data: {
        userId, name: input.name?.trim() || 'Untitled item', brand: input.brand ?? undefined,
        categoryId: await this.categoryId(input.categorySlug), colors: input.colors ?? [],
        pattern: input.pattern ?? undefined, attributes: input.attributes, originalAssetId: asset.id,
        userCorrected: !!(input.categorySlug || input.colors?.length), ...extra,
      },
    });
    const { job } = await this.jobs.enqueue({
      userId, type: 'GARMENT_PROCESS', payload: { itemId: item.id }, idempotencyKey: `garment:${item.id}`, credit: 'GARMENT_JOB',
    });
    return { item, jobId: job.id };
  }

  /** Try a piece whose processing failed again, when the user asks for it (never automatically). */
  async retry(userId: string, id: string) {
    const item = await this.db.wardrobeItem.findFirst({ where: { id, userId } });
    if (!item) throw new NotFoundException('Item not found');
    if (item.status !== 'FAILED') throw new BadRequestException('Only a piece that failed can be tried again');
    const { job } = await this.jobs.enqueue({
      userId, type: 'GARMENT_PROCESS', payload: { itemId: item.id }, idempotencyKey: `garment:${item.id}:retry:${Date.now()}`, credit: 'GARMENT_JOB',
      within: async (tx) => { await tx.wardrobeItem.update({ where: { id: item.id }, data: { status: 'PROCESSING' } }); },
    });
    return { jobId: job.id };
  }

  /** Job handler. Idempotent: re-running overwrites AI labels and the processed asset. */
  async processGarment(userId: string, itemId: string, signal: AbortSignal) {
    const item = await this.db.wardrobeItem.findFirst({ where: { id: itemId, userId } });
    if (!item?.originalAssetId) throw new PermanentJobError('item or original image missing');
    const { data } = await this.assets.readOwned(userId, item.originalAssetId);
    const analysis = await this.ai.analyzeGarment(data, signal);
    const catalog = await this.ai.catalogImage(data, signal);
    const clean = await sanitizeImage(catalog, env().MAX_UPLOAD_BYTES).catch(() => { throw new PermanentJobError('provider returned an invalid image'); });
    const processed = await this.assets.storeSanitized(userId, 'GARMENT_PROCESSED', clean.data, clean.mimeType, clean.width, clean.height, this.ai.meta.isMock);
    const labels = { ...analysis, provider: this.ai.meta.name, model: this.ai.meta.model, isMock: this.ai.meta.isMock };
    await this.db.wardrobeItem.update({
      where: { id: item.id },
      data: {
        aiLabels: labels as unknown as Prisma.InputJsonValue,
        processedAssetId: processed.id,
        status: 'READY',
        // Per-field: AI only fills what the user left empty; anything the user supplied wins.
        ...(item.name === 'Untitled item' && analysis.name?.trim() ? { name: analysis.name.trim().slice(0, 200) } : {}),
        ...(item.colors.length ? {} : { colors: analysis.colors }),
        ...(item.pattern ? {} : { pattern: analysis.pattern }),
        ...(item.categoryId ? {} : { categoryId: (await this.db.garmentCategory.findUnique({ where: { slug: analysis.category ?? '' } }))?.id }),
      },
    });
    await this.db.aiUsage.create({ data: { userId, operation: 'garment_process', provider: this.ai.meta.name, model: this.ai.meta.model } });
    return { itemId: item.id, processedAssetId: processed.id, labels } as unknown as Prisma.InputJsonValue;
  }

  list(userId: string, q: { category?: string; favorite?: boolean }) {
    return this.db.wardrobeItem.findMany({
      where: {
        userId,
        ...(q.category ? { category: { slug: q.category } } : {}),
        ...(q.favorite ? { favorites: { some: { userId } } } : {}),
      },
      include: { category: { select: { slug: true, name: true } }, favorites: { where: { userId }, select: { createdAt: true } } },
      orderBy: { createdAt: 'desc' },
    }).then((rows) => rows.map(({ favorites, ...r }) => ({ ...r, isFavorite: favorites.length > 0 })));
  }

  async getOwned(userId: string, id: string) {
    const i = await this.db.wardrobeItem.findFirst({
      where: { id, userId },
      include: { category: true, sourceUrl: true, variant: true, favorites: { where: { userId }, select: { createdAt: true } } },
    });
    if (!i) throw new NotFoundException('Item not found');
    const { favorites, ...rest } = i;
    return { ...rest, isFavorite: favorites.length > 0 };
  }

  /** User corrections. Marks the item corrected so later AI passes don't overwrite. */
  async update(userId: string, id: string, input: ItemInput) {
    await this.getOwned(userId, id);
    return this.db.wardrobeItem.update({
      where: { id },
      data: {
        name: input.name, brand: input.brand, colors: input.colors, pattern: input.pattern, attributes: input.attributes,
        ...(input.categorySlug !== undefined ? { categoryId: await this.categoryId(input.categorySlug) } : {}),
        userCorrected: true,
      },
    });
  }

  async remove(userId: string, id: string) {
    const i = await this.getOwned(userId, id);
    await this.db.wardrobeItem.delete({ where: { id } });
    for (const a of [i.originalAssetId, i.processedAssetId, i.frontAssetId]) if (a) await this.assets.deleteOwned(userId, a).catch(() => undefined);
  }

  async setFavorite(userId: string, id: string, fav: boolean) {
    await this.getOwned(userId, id);
    if (fav) await this.db.favoriteItem.upsert({ where: { userId_wardrobeItemId: { userId, wardrobeItemId: id } }, create: { userId, wardrobeItemId: id }, update: {} });
    else await this.db.favoriteItem.deleteMany({ where: { userId, wardrobeItemId: id } });
    return { id, isFavorite: fav };
  }

  // ---------- URL import ----------
  async importPreview(userId: string, rawUrl: string) {
    let url: URL;
    try { url = validateUrl(rawUrl); } catch (e) { throw new BadRequestException((e as Error).message); }
    const fallback = async (reason: string) => {
      const s = await this.db.garmentSourceUrl.create({ data: { userId, url: url.toString(), domain: url.hostname, status: 'UNSUPPORTED', error: reason.slice(0, 300) } });
      return { supported: false as const, sourceUrlId: s.id, reason, fallback: 'image_upload' as const };
    };
    try {
      if (!(await robotsAllows(url))) return fallback('This site does not permit automated product import');
      const r = await safeFetch(url.toString(), { maxBytes: 3_000_000, accept: 'text/html', allowedTypes: /text\/html|application\/xhtml/ });
      if (r.status !== 200) return fallback(`Site responded with ${r.status}`);
      const p = parseProductHtml(r.body.toString('utf8'), r.finalUrl);
      if (!p) return fallback('No product information found on this page');
      const category = guessCategory(p.category, p.name);
      const s = await this.db.garmentSourceUrl.create({
        data: {
          userId, url: r.finalUrl.toString(), domain: r.finalUrl.hostname, status: 'FETCHED', title: p.name, brand: p.brand,
          meta: { category, color: p.color, imageUrls: p.imageUrls, priceMinor: p.priceMinor, currency: p.currency },
          variants: {
            create: (p.variants.length ? p.variants : [{ name: p.name, color: p.color, imageUrls: p.imageUrls, priceMinor: p.priceMinor, currency: p.currency }])
              .map((v) => ({ ...v, imageUrls: v.imageUrls.length ? v.imageUrls : p.imageUrls })),
          },
        },
        include: { variants: true },
      });
      return {
        supported: true as const, sourceUrlId: s.id, name: p.name, brand: p.brand, category, color: p.color,
        priceMinor: p.priceMinor, currency: p.currency, imageUrls: p.imageUrls,
        variants: s.variants.map((v) => ({ id: v.id, name: v.name, color: v.color, size: v.size, priceMinor: v.priceMinor, currency: v.currency, imageUrls: v.imageUrls })),
      };
    } catch (e) {
      if (e instanceof FetchBlockedError) {
        if (e instanceof UrlRejectedError) throw new BadRequestException(e.message);
        return fallback(e.message);
      }
      throw e;
    }
  }

  /** User confirmed garment + variant. Only images from the stored preview can be fetched (no open proxy). */
  async importConfirm(userId: string, sourceUrlId: string, b: { imageUrl: string; variantId?: string } & ItemInput) {
    const src = await this.db.garmentSourceUrl.findFirst({ where: { id: sourceUrlId, userId, status: 'FETCHED' }, include: { variants: true } });
    if (!src) throw new NotFoundException('Import not found');
    const variant = b.variantId ? src.variants.find((v) => v.id === b.variantId) : undefined;
    if (b.variantId && !variant) throw new BadRequestException('Unknown variant');
    const allowed = new Set([...((src.meta as { imageUrls?: string[] })?.imageUrls ?? []), ...src.variants.flatMap((v) => v.imageUrls)]);
    if (!allowed.has(b.imageUrl)) throw new BadRequestException('Image must be one of the imported product images');
    let img;
    try {
      img = await safeFetch(b.imageUrl, { maxBytes: 12_000_000, accept: 'image/*', allowedTypes: /^image\//, timeoutMs: 10_000 });
    } catch (e) {
      throw new BadRequestException(`Could not download product image (${(e as Error).message}). Upload it manually instead.`);
    }
    if (img.status !== 200) throw new BadRequestException('Could not download product image. Upload it manually instead.');
    const asset = await this.assets.ingestUpload(userId, 'GARMENT_ORIGINAL', img.body);
    const meta = (src.meta ?? {}) as { category?: string; color?: string };
    return this.createFromAsset(userId, asset.id, {
      name: b.name ?? variant?.name ?? src.title ?? undefined,
      brand: b.brand ?? src.brand,
      categorySlug: b.categorySlug ?? meta.category ?? null,
      colors: b.colors ?? (variant?.color ?? meta.color ? [String(variant?.color ?? meta.color).toLowerCase()] : undefined),
      pattern: b.pattern, attributes: b.attributes,
    }, { sourceUrlId: src.id, variantId: variant?.id, priceMinor: variant?.priceMinor ?? undefined, currency: variant?.currency ?? undefined });
  }
}
