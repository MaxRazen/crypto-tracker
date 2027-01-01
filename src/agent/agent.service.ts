import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { CronTime } from 'cron';
import { Subscription } from 'rxjs';
import { Repository } from 'typeorm';
import { EventService } from '../event/event.service';
import { RuleTriggeredEvent } from '../event/event.types';
import { AgentNoteActor, AgentNoteEntity } from './entities/agent-note.entity';
import { AgentRunLogEntity } from './entities/agent-run-log.entity';
import { AgentSettingsEntity } from './entities/agent-settings.entity';
import { unknownPlaceholders } from './prompt-template';

const ID = 1;
const MINUTE = 60_000;
/** run-agent.sh kills a run after 30m + 1m; later than that its report was lost */
const RUN_TIMEOUT = 31 * MINUTE;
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
export class AgentService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AgentService.name);
  private ruleSub: Subscription | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    @InjectRepository(AgentSettingsEntity)
    private readonly settings: Repository<AgentSettingsEntity>,
    @InjectRepository(AgentNoteEntity)
    private readonly notes: Repository<AgentNoteEntity>,
    @InjectRepository(AgentRunLogEntity)
    private readonly runLogs: Repository<AgentRunLogEntity>,
    private readonly eventService: EventService,
  ) {}

  onModuleInit() {
    this.ruleSub = this.eventService.onRuleTriggered$.subscribe((event) => {
      if (!event.rule.actions.some((a) => a.type === 'run_agent')) return;
      this.requestRun(event).catch((err) =>
        this.logger.error(
          `Rule ${event.rule.uid} could not schedule an agent run: ${err.message}`,
        ),
      );
    });
  }

  onModuleDestroy() {
    this.ruleSub?.unsubscribe();
  }

  /** One read-then-write of the settings row at a time: rules can fire in the same tick */
  private exclusive<T>(change: () => Promise<T>): Promise<T> {
    const result = this.queue.then(change);
    this.queue = result.catch(() => undefined);
    return result;
  }

  async getSettings(): Promise<AgentSettingsEntity> {
    return (
      (await this.settings.findOneBy({ id: ID })) ?? {
        id: ID,
        prompt: '',
        enabled: false,
        cron: null,
        cronNextAt: null,
        runAt: null,
        ruleRunAt: null,
        pendingTriggers: null,
        runTriggers: null,
        lastRunAt: null,
        previousRunAt: null,
        lastFinishedAt: null,
      }
    );
  }

  /** The part of the settings the agent sees. */
  async getSchedule() {
    const { enabled, cron, cronNextAt, runAt, ruleRunAt } =
      await this.getSettings();
    return { enabled, cron, cronNextAt, runAt, ruleRunAt };
  }

  updateSettings(patch: AgentSettingsPatch): Promise<AgentSettingsEntity> {
    return this.exclusive(() => this.applyPatch(patch));
  }

  private async applyPatch(
    patch: AgentSettingsPatch,
  ): Promise<AgentSettingsEntity> {
    const current = await this.getSettings();
    const next = { ...current };

    if (patch.prompt != null) {
      const unknown = unknownPlaceholders(patch.prompt);
      if (unknown.length) {
        throw new BadRequestException(
          `Unknown placeholder ${unknown.join(', ')}; use {{now}}, {{lastRun}}, {{stake}}, {{balance:ASSET}}, {{activity:1-100}} or {{event_log:1-100}}`,
        );
      }
      next.prompt = patch.prompt.trim();
    }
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
    if (switchedOn && next.ruleRunAt <= Date.now()) next.ruleRunAt = null;
    if (switchedOn || next.cron !== current.cron) {
      next.cronNextAt = next.cron && nextCronAt(next.cron);
    }
    return this.settings.save(next);
  }

  /** True when a run is due. Consumes it: a claimed run is not offered again. */
  claimRun(): Promise<boolean> {
    return this.exclusive(() => this.takeDueRun());
  }

  private async takeDueRun(): Promise<boolean> {
    const s = await this.getSettings();
    const now = Date.now();
    const cronDue = s.cronNextAt !== null && s.cronNextAt <= now;
    const runAtDue = s.runAt !== null && s.runAt <= now;
    const ruleRunDue = s.ruleRunAt !== null && s.ruleRunAt <= now;
    if (!s.enabled || (!cronDue && !runAtDue && !ruleRunDue)) return false;

    await this.settings.update(ID, {
      lastRunAt: now,
      previousRunAt: s.lastRunAt,
      // Whatever started this run, it answers the rules that fired before it
      ruleRunAt: null,
      runTriggers: s.pendingTriggers,
      pendingTriggers: null,
      ...(cronDue && { cronNextAt: nextCronAt(s.cron) }),
      ...(runAtDue && { runAt: null }),
    });
    return true;
  }

  /** A rule with a run_agent action fired: make sure a run starts soon and knows why. */
  private requestRun(event: RuleTriggeredEvent): Promise<void> {
    return this.exclusive(async () => {
      const s = await this.getSettings();
      const { rule, price, timestamp } = event;
      if (!s.enabled) {
        this.logger.warn(
          `Rule ${rule.uid} asked for an agent run, but scheduled runs are off`,
        );
        return;
      }

      const now = Date.now();
      const running =
        s.lastRunAt !== null &&
        s.lastRunAt > (s.lastFinishedAt ?? 0) &&
        now - s.lastRunAt < RUN_TIMEOUT;
      const next = Math.min(
        ...[s.cronNextAt, s.runAt, s.ruleRunAt].map((at) => at ?? Infinity),
      );
      const soonEnough = now + (running ? 10 : 5) * MINUTE;

      await this.settings.update(ID, {
        pendingTriggers: [
          ...(s.pendingTriggers ?? []),
          {
            ruleUid: rule.uid,
            pair: rule.pair,
            conditions: rule.activators.map(
              (a) => `${a.type} ${a.side} ${a.value} [${a.timeframe}]`,
            ),
            price,
            at: timestamp,
          },
        ],
        ...(next > soonEnough && {
          ruleRunAt: now + (running ? 10 : 1) * MINUTE,
        }),
      });
    });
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

  /** A run ended. Only failures are kept. */
  async logRun(exitCode: number, output: string): Promise<void> {
    await this.exclusive(() =>
      this.settings.update(ID, { lastFinishedAt: Date.now() }),
    );
    if (exitCode === 0) return;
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
