import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { ActivityService } from '../../activity/activity.service';
import { ActivityKind } from '../../activity/activity.entity';

@ApiTags('activity')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('api/activity')
export class ApiActivityController {
  constructor(private readonly activity: ActivityService) {}

  @Get()
  @ApiOperation({
    summary:
      'Audit trail, newest first: rule triggers, order status changes, rule edits, agent actions and agent journal notes',
  })
  @ApiQuery({ name: 'since', required: false, description: 'Unix time, ms' })
  @ApiQuery({
    name: 'kinds',
    required: false,
    description:
      'Comma-separated: rule_triggered, order_status, rule_edit, agent_action, journal',
  })
  @ApiQuery({ name: 'limit', required: false, description: 'Max 500' })
  list(
    @Query('since') since?: string,
    @Query('kinds') kinds?: string,
    @Query('limit') limit?: string,
  ) {
    return this.activity.find({
      since: Number(since) || undefined,
      kinds: kinds ? (kinds.split(',') as ActivityKind[]) : undefined,
      limit: Number(limit) || undefined,
    });
  }
}
