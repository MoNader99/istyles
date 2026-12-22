import { Global, Module } from '@nestjs/common';
import { AI_PROVIDER } from './provider.js';
import { MockAiProvider } from './mock.provider.js';
import { LocalAiProvider } from './local.provider.js';
import { env } from '../config/env.js';

@Global()
@Module({
  providers: [{ provide: AI_PROVIDER, useFactory: () => (env().AI_PROVIDER === 'local' ? new LocalAiProvider() : new MockAiProvider()) }],
  exports: [AI_PROVIDER],
})
export class AiModule {}
