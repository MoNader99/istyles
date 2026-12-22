import { Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { JobsService } from './jobs.service.js';

const view = (j: Awaited<ReturnType<JobsService['getOwned']>>) => ({
  id: j.id, type: j.type, status: j.status, result: j.result, error: j.error, attempts: j.attempts,
  createdAt: j.createdAt, startedAt: j.startedAt, finishedAt: j.finishedAt,
});

@ApiTags('jobs')
@ApiBearerAuth()
@Controller('jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}
  @Get(':id')
  async get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return view(await this.jobs.getOwned(u.id, id));
  }
  @Post(':id/cancel')
  async cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return view(await this.jobs.cancel(u.id, id));
  }
}
