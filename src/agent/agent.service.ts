import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { CronTime } from 'cron';
import { Repository } from 'typeorm';
import { AgentNoteActor, AgentNoteEntity } from './entities/agent-note.entity';
import { AgentRunLogEntity } from './entities/agent-run-log.entity';
import { AgentSettingsEntity } from './entities/agent-settings.entity';

const ID = 1;
export const NOTE_MAX_LENGTH = 2000;

/** Fields left undefined stay as they are; null clears a schedule slot. */
export type AgentSettingsPatch = {
  prompt?: string;
  enabled?: boolean;
  cron?: string | null;
  /** ISO datetime with an offset */
  runAt?: string | null;
};

@Injectable()
export class AgentService {
  constructor(
    @InjectRepository(AgentSettingsEntity)
    private readonly settings: Repository<AgentSettingsEntity>,
    @InjectRepository(AgentNoteEntity)
    private readonly notes: Repository<AgentNoteEntity>,
    @InjectRepository(AgentRunLogEntity)
    private readonly runLogs: Repository<AgentRunLogEntity>,
  ) {}

  async getSettings(): Promise<AgentSettingsEntity> {
    return (
      (await this.settings.findOneBy({ id: ID })) ?? {
        id: ID,
        prompt: '',
        enabled: false,
        cron: null,
        cronNextAt: null,
        runAt: null,
        lastRunAt: null,
      }
    );
  }

  /** The part of the settings the agent sees. */
  async getSchedule() {
    const { enabled, cron, cronNextAt, runAt } = await this.getSettings();
    return { enabled, cron, cronNextAt, runAt };
  }

  async updateSettings(
    patch: AgentSettingsPatch,
  ): Promise<AgentSettingsEntity> {
    const current = await this.getSettings();
    const next = { ...current };

    if (patch.prompt != null) next.prompt = patch.prompt.trim();
    if (patch.enabled != null) next.enabled = patch.enabled;
    if (patch.cron !== undefined) next.cron = patch.cron?.trim() || null;
    if (patch.runAt !== undefined) {
      next.runAt = patch.runAt ? parseRunAt(patch.runAt) : null;
    }

    if (next.enabled && !next.prompt) {
      throw new BadRequestException(
        'The prompt cannot be empty while scheduled runs are on',
      );
    }

    // Runs missed while switched off must not all fire on switching back on
    const switchedOn = next.enabled && !current.enabled;
    if (switchedOn && next.runAt <= Date.now()) next.runAt = null;
    if (switchedOn || next.cron !== current.cron) {
      next.cronNextAt = next.cron && nextCronAt(next.cron);
    }
    return this.settings.save(next);
  }

  /** True when a run is due. Consumes it: a claimed run is not offered again. */
  async claimRun(): Promise<boolean> {
    const s = await this.getSettings();
    const now = Date.now();
    const cronDue = s.cronNextAt !== null && s.cronNextAt <= now;
    const runAtDue = s.runAt !== null && s.runAt <= now;
    if (!s.enabled || (!cronDue && !runAtDue)) return false;

    await this.settings.update(ID, {
      lastRunAt: now,
      ...(cronDue && { cronNextAt: nextCronAt(s.cron) }),
      ...(runAtDue && { runAt: null }),
    });
    return true;
  }

  listNotes(limit = 200): Promise<AgentNoteEntity[]> {
    // shortcut: the WebUI shows only the newest 200 notes, add paging when that is not enough
    return this.notes.find({ order: { id: 'DESC' }, take: limit });
  }

  addNote(note: string, actor: AgentNoteActor): Promise<AgentNoteEntity> {
    return this.notes.save({ note, actor, createdAt: Date.now() });
  }

  async updateNote(id: number, note: string): Promise<void> {
    const { affected } = await this.notes.update(id, { note });
    if (!affected) throw new NotFoundException(`note ${id} not found`);
  }

  async deleteNote(id: number): Promise<void> {
    await this.notes.delete(id);
  }

  listRunLogs(): Promise<AgentRunLogEntity[]> {
    return this.runLogs.find({ order: { id: 'DESC' }, take: 20 });
  }

  async logRun(exitCode: number, output: string): Promise<void> {
    await this.runLogs.insert({ createdAt: Date.now(), exitCode, output });
  }
}

function nextCronAt(cron: string): number {
  // The library also takes a seconds field and aliases like @daily
  if (cron.split(/\s+/).length !== 5) {
    throw new BadRequestException(
      'cron must have 5 fields: minute hour day month weekday',
    );
  }
  try {
    return new CronTime(cron, 'UTC').sendAt().toMillis();
  } catch (err) {
    throw new BadRequestException(
      `Invalid cron "${cron}": ${err.message.split('\n')[0]}`,
    );
  }
}

function parseRunAt(value: string): number {
  // Without an offset the time would be read in the server's own timezone
  const at = /T.*(Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(at)) {
    throw new BadRequestException(
      'runAt must be an ISO datetime with an offset, e.g. 2026-12-28T15:00:00Z',
    );
  }
  if (at <= Date.now()) {
    throw new BadRequestException(
      `runAt must be in the future (now: ${new Date().toISOString()})`,
    );
  }
  return at;
}
