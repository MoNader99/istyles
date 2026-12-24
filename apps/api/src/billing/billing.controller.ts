import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { QuotaService } from './quota.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

@ApiTags('billing')
@ApiBearerAuth()
@Controller('me')
export class BillingController {
  constructor(private readonly quota: QuotaService, private readonly db: PrismaService) {}
  @Get('quota')
  quotaStatus(@CurrentUser() u: AuthUser) {
    return this.quota.status(u.id);
  }
  @Get('plan')
  plan(@CurrentUser() u: AuthUser) {
    return this.quota.plan(u.id);
  }
  @Get('ai-usage')
  usage(@CurrentUser() u: AuthUser) {
    return this.db.aiUsage.findMany({
      where: { userId: u.id }, orderBy: { createdAt: 'desc' }, take: 100,
      select: { provider: true, model: true, operation: true, costUsdMicros: true, durationMs: true, createdAt: true },
    }).then((r) => r.map((x) => ({ ...x, costUsdMicros: Number(x.costUsdMicros) })));
  }
}
