import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { ConsentService } from './consent.service.js';
import { SecurityEvents } from '../common/security-events.js';

const Body_ = z.object({
  type: z.enum(['TERMS', 'PRIVACY_POLICY', 'BODY_PHOTO_PROCESSING_LOCAL', 'BODY_PHOTO_EXTERNAL_AI', 'GARMENT_EXTERNAL_AI']),
  granted: z.boolean(),
}).strict();

@ApiTags('consent')
@ApiBearerAuth()
@Controller('me/consents')
export class ConsentController {
  constructor(private readonly consents: ConsentService, private readonly events: SecurityEvents) {}
  @Get()
  get(@CurrentUser() u: AuthUser) {
    return this.consents.current(u.id);
  }
  @Post()
  async set(@CurrentUser() u: AuthUser, @Body(new ZodPipe(Body_)) b: z.infer<typeof Body_>) {
    const r = await this.consents.record(u.id, b.type, b.granted);
    await this.events.record('consent.changed', { userId: u.id, metadata: { type: b.type, granted: b.granted } });
    return r;
  }
}
