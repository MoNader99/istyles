import { Body, Controller, HttpCode, Ip, Post, Headers } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe.js';
import { env } from '../config/env.js';
import { AuthService } from './auth.service.js';
import { CurrentUser, Public, type AuthUser } from './decorators.js';

const Credentials = z.object({
  email: z.string().email().max(254),
  password: z.string().min(10, 'at least 10 characters').max(128),
});
type Credentials = z.infer<typeof Credentials>;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: () => env().AUTH_REGISTER_LIMIT_PER_MIN, ttl: 60_000 } })
  @Post('register')
  register(@Body(new ZodPipe(Credentials)) b: Credentials, @Ip() ip: string, @Headers('user-agent') ua?: string) {
    return this.auth.register(b.email, b.password, ip, ua);
  }

  @Public()
  @Throttle({ default: { limit: () => env().AUTH_LOGIN_LIMIT_PER_MIN, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  login(@Body(new ZodPipe(Credentials)) b: Credentials, @Ip() ip: string, @Headers('user-agent') ua?: string) {
    return this.auth.login(b.email, b.password, ip, ua);
  }

  @ApiBearerAuth()
  @HttpCode(204)
  @Post('logout')
  async logout(@CurrentUser() u: AuthUser) {
    await this.auth.logout(u.sessionId, u.id);
  }

  @ApiBearerAuth()
  @HttpCode(204)
  @Post('logout-all')
  async logoutAll(@CurrentUser() u: AuthUser) {
    await this.auth.logoutAll(u.id);
  }
}
