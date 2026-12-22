import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.service.js';
import { SecurityEventsModule } from './common/security-events.js';
import { AuthService } from './auth/auth.service.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthController } from './auth/auth.controller.js';
import { AssetsService } from './assets/assets.service.js';
import { AssetsController } from './assets/assets.controller.js';
import { LocalFsStorageDriver, StorageDriver } from './storage/storage.driver.js';
import { HealthController } from './health/health.controller.js';

@Module({
  imports: [
    PrismaModule,
    SecurityEventsModule,
    ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }] }),
  ],
  controllers: [HealthController, AuthController, AssetsController],
  providers: [
    AuthService,
    AssetsService,
    { provide: StorageDriver, useClass: LocalFsStorageDriver },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
