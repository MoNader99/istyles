import { Body, Controller, Delete, HttpCode, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import argon2 from 'argon2';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AssetsService } from '../assets/assets.service.js';

const Req = z.object({ password: z.string().min(1).max(128), confirm: z.literal('DELETE') }).strict();

@ApiTags('account')
@ApiBearerAuth()
@Controller('me')
export class AccountController {
  constructor(private readonly db: PrismaService, private readonly assets: AssetsService) {}

  /** Irreversible: removes every file and row owned by the user. A pseudonymous receipt is kept. */
  @Delete()
  @HttpCode(200)
  async deleteAccount(@CurrentUser() u: AuthUser, @Body(new ZodPipe(Req)) b: z.infer<typeof Req>) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: u.id } });
    if (!(await argon2.verify(user.passwordHash, b.password))) throw new UnauthorizedException('Password incorrect');
    const receipt = await this.db.dataDeletionRequest.create({ data: { subjectId: u.id, scope: 'account' } });
    await this.db.session.updateMany({ where: { userId: u.id }, data: { revokedAt: new Date() } });
    try {
      const count = await this.assets.purgeAllForUser(u.id);
      await this.db.$transaction([
        this.db.securityEvent.updateMany({ where: { userId: u.id }, data: { userId: null } }),
        this.db.couple.deleteMany({ where: { members: { some: { userId: u.id } } } }), // the partner is disconnected
        this.db.user.delete({ where: { id: u.id } }), // cascades every owned table
        this.db.dataDeletionRequest.update({ where: { id: receipt.id }, data: { status: 'COMPLETED', completedAt: new Date(), assetsCount: count } }),
      ]);
      await this.db.securityEvent.create({ data: { type: 'account.deleted', metadata: { receiptId: receipt.id } } });
      return { deleted: true, receiptId: receipt.id };
    } catch (e) {
      await this.db.dataDeletionRequest.update({ where: { id: receipt.id }, data: { status: 'FAILED', error: String(e).slice(0, 300) } });
      throw e;
    }
  }
}
