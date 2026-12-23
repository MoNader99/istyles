import { Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { TodayService } from './today.service.js';

@ApiTags('today')
@ApiBearerAuth()
@Controller('today')
export class TodayController {
  constructor(private readonly t: TodayService) {}

  /** Today's outfit and its try-on on the newest photo (null while none exists). */
  @Get()
  get(@CurrentUser() u: AuthUser) {
    return this.t.today(u.id);
  }

  /** Render today's look now if it is not rendered or rendering yet (idempotent per day). */
  @Post('prerender')
  prerender(@CurrentUser() u: AuthUser) {
    return this.t.prerender(u.id);
  }
}
