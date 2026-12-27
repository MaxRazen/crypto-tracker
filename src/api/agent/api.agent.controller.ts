import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AgentAuthGuard } from '../../auth/agent-auth.guard';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { AgentService } from '../../agent/agent.service';
import {
  AgentNoteDto,
  AgentRunLogDto,
  UpdateAgentSettingsDto,
} from './dto/agent.dto';

@ApiTags('agent')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('api/agent')
export class ApiAgentController {
  constructor(private readonly agent: AgentService) {}

  @Get()
  @ApiOperation({ summary: 'Prompt and schedule' })
  getSettings() {
    return this.agent.getSettings();
  }

  @Patch()
  @ApiOperation({ summary: 'Update the prompt or the schedule (partial)' })
  updateSettings(@Body() dto: UpdateAgentSettingsDto) {
    return this.agent.updateSettings(dto);
  }

  @Get('notes')
  @ApiOperation({ summary: 'Notes shared with the agent, newest first' })
  listNotes() {
    return this.agent.listNotes();
  }

  @Post('notes')
  @ApiOperation({ summary: 'Leave a note for the agent' })
  addNote(@Body() dto: AgentNoteDto) {
    return this.agent.addNote(dto.note, 'user');
  }

  @Patch('notes/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Edit a note' })
  updateNote(@Param('id', ParseIntPipe) id: number, @Body() dto: AgentNoteDto) {
    return this.agent.updateNote(id, dto.note);
  }

  @Delete('notes/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a note' })
  deleteNote(@Param('id', ParseIntPipe) id: number) {
    return this.agent.deleteNote(id);
  }

  @Get('run-logs')
  @ApiOperation({ summary: 'Output of the last 20 failed runs, newest first' })
  listRunLogs() {
    return this.agent.listRunLogs();
  }
}

/** Called by scripts/run-agent.sh on the host, with the agent's own token. */
@ApiTags('agent')
@ApiBearerAuth('JWT-auth')
@UseGuards(AgentAuthGuard)
@Controller('api/agent/runs')
export class ApiAgentRunnerController {
  constructor(private readonly agent: AgentService) {}

  @Post('claim')
  @ApiOperation({
    summary: 'Take the due run: 200 means start it, 204 nothing is due',
  })
  async claim(@Res({ passthrough: true }) res: any): Promise<void> {
    res.status((await this.agent.claimRun()) ? 200 : 204);
  }

  @Post('log')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Report that a run ended; the output is kept if it failed',
  })
  log(@Body() dto: AgentRunLogDto) {
    return this.agent.logRun(dto.exitCode, dto.output);
  }
}
