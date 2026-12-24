import { Body, Controller, Get, Put, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { decryptJson, encryptJson } from '../common/crypto.js';

const cm = (max: number) => z.number().positive().max(max).optional();
export const Measurements = z
  .object({
    heightCm: cm(260), weightKg: cm(400), chestCm: cm(250), waistCm: cm(250), hipsCm: cm(250),
    inseamCm: cm(150), shoulderCm: cm(100), armLengthCm: cm(120), neckCm: cm(80),
  })
  .strict()
  .refine((m) => Object.keys(m).length > 0, 'at least one measurement');
type Measurements = z.infer<typeof Measurements>;

const ProfileUpdate = z.object({
  displayName: z.string().trim().max(80).nullable().optional(),
  bodySetupMode: z.enum(['NOT_SET', 'SKIPPED', 'MANUAL_MEASUREMENTS', 'MEASUREMENT_PHOTOS', 'TRYON_PHOTOS_ONLY']).optional(),
  unitSystem: z.enum(['metric', 'imperial']).optional(),
  /** Try-on dress rules the user confirms (suggested from their photo in profile.styleHints). */
  baseLayer: z.enum(['boxers', 'bra_briefs']).nullable().optional(),
  hijab: z.boolean().nullable().optional(),
  /** A child's profile: always fully dressed (services/ai modesty rule 4). */
  child: z.boolean().nullable().optional(),
}).strict();

/** The user's mannequin: a base body and sliders (0..1, 0.5 = average). Body data: encrypted, never shared. */
const unit = z.number().min(0).max(1);
export const Mannequin = z.object({
  base: z.enum(['feminine', 'masculine']),
  tone: z.enum(['porcelain', 'sand', 'stone', 'cocoa', 'graphite']),
  height: unit, weight: unit, muscle: unit, shoulders: unit, bust: unit, waist: unit, belly: unit, hips: unit,
  butt: unit, thighs: unit, calves: unit, arms: unit, legs: unit,
  preset: z.string().trim().max(24).optional(),
}).strict();
type Mannequin = z.infer<typeof Mannequin>;

const tag = z.string().trim().min(1).max(40);
const Preferences = z.object({
  styles: z.array(tag).max(20).optional(),
  favoriteColors: z.array(tag).max(20).optional(),
  avoidColors: z.array(tag).max(20).optional(),
  occasions: z.array(tag).max(20).optional(),
  fitPreference: z.string().max(40).nullable().optional(),
}).strict();

@ApiTags('profile')
@ApiBearerAuth()
@Controller('me')
export class ProfileController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  async me(@CurrentUser() u: AuthUser) {
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: u.id },
      select: { id: true, email: true, createdAt: true, profile: { omit: { mannequinEnc: true } }, preference: true },
    });
    return { ...user, measurements: await this.currentMeasurements(u.id) };
  }

  @Put('profile')
  updateProfile(@CurrentUser() u: AuthUser, @Body(new ZodPipe(ProfileUpdate)) b: z.infer<typeof ProfileUpdate>) {
    return this.db.profile.upsert({ where: { userId: u.id }, create: { userId: u.id, ...b }, update: b, omit: { mannequinEnc: true } });
  }

  @Put('preferences')
  updatePrefs(@CurrentUser() u: AuthUser, @Body(new ZodPipe(Preferences)) b: z.infer<typeof Preferences>) {
    return this.db.userPreference.upsert({ where: { userId: u.id }, create: { userId: u.id, ...b }, update: b });
  }

  /** Manual measurements; previous record kept as history, encrypted at rest. */
  @Post('measurements')
  async setMeasurements(@CurrentUser() u: AuthUser, @Body(new ZodPipe(Measurements)) m: Measurements) {
    await this.db.$transaction([
      this.db.bodyMeasurement.updateMany({ where: { userId: u.id, isCurrent: true }, data: { isCurrent: false } }),
      this.db.bodyMeasurement.create({ data: { userId: u.id, source: 'MANUAL', payloadEnc: new Uint8Array(encryptJson(m)) } }),
      this.db.profile.update({ where: { userId: u.id }, data: { bodySetupMode: 'MANUAL_MEASUREMENTS' } }),
    ]);
    return this.currentMeasurements(u.id);
  }

  @Get('measurements')
  measurements(@CurrentUser() u: AuthUser) {
    return this.currentMeasurements(u.id);
  }

  /** The user's own mannequin shape (null until they shape it). Only ever read by its owner. */
  @Get('mannequin')
  async mannequin(@CurrentUser() u: AuthUser) {
    const p = await this.db.profile.findUnique({ where: { userId: u.id }, select: { mannequinEnc: true } });
    return { shape: p?.mannequinEnc ? decryptJson<Mannequin>(p.mannequinEnc) : null };
  }

  @Put('mannequin')
  async setMannequin(@CurrentUser() u: AuthUser, @Body(new ZodPipe(Mannequin)) m: Mannequin) {
    const mannequinEnc = new Uint8Array(encryptJson(m));
    await this.db.profile.upsert({ where: { userId: u.id }, create: { userId: u.id, mannequinEnc }, update: { mannequinEnc } });
    return { shape: m };
  }

  private async currentMeasurements(userId: string) {
    const r = await this.db.bodyMeasurement.findFirst({ where: { userId, isCurrent: true }, orderBy: { createdAt: 'desc' } });
    return r ? { source: r.source, updatedAt: r.createdAt, values: decryptJson<Measurements>(r.payloadEnc) } : null;
  }
}
