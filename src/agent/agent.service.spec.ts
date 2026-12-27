import { DataSource } from 'typeorm';
import { AgentService } from './agent.service';
import { AgentNoteEntity } from './entities/agent-note.entity';
import { AgentRunLogEntity } from './entities/agent-run-log.entity';
import { AgentSettingsEntity } from './entities/agent-settings.entity';

const HOUR = 3_600_000;
const START = Date.parse('2026-01-01T07:30:00Z');
const iso = (at: number) => new Date(at).toISOString();

describe('AgentService', () => {
  let db: DataSource;
  let service: AgentService;
  let now: number;

  beforeEach(async () => {
    // Only the clock is faked: sqlite needs real timers
    now = START;
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] });
    db = await new DataSource({
      type: 'sqlite',
      database: ':memory:',
      entities: [AgentSettingsEntity, AgentNoteEntity, AgentRunLogEntity],
      synchronize: true,
    }).initialize();
    service = new AgentService(
      db.getRepository(AgentSettingsEntity),
      db.getRepository(AgentNoteEntity),
      db.getRepository(AgentRunLogEntity),
    );
  });

  afterEach(async () => {
    await db.destroy();
    jest.useRealTimers();
  });

  const advance = (ms: number) => jest.setSystemTime((now += ms));

  it('starts a cron run once, then waits for the next time', async () => {
    await service.updateSettings({
      prompt: 'p',
      enabled: true,
      cron: '0 8 * * *',
    });
    expect(await service.claimRun()).toBe(false);

    advance(HOUR);
    expect(await service.claimRun()).toBe(true);
    expect(await service.claimRun()).toBe(false);
    expect(await service.getSettings()).toMatchObject({
      lastRunAt: now,
      cronNextAt: Date.parse('2026-01-02T08:00:00Z'),
    });
  });

  it('starts a one-off run next to the cron, and merges the two when both are due', async () => {
    await service.updateSettings({
      prompt: 'p',
      enabled: true,
      cron: '0 8 * * *',
      runAt: iso(START + 60_000),
    });

    advance(60_000);
    expect(await service.claimRun()).toBe(true);
    expect(await service.getSettings()).toMatchObject({
      runAt: null,
      cron: '0 8 * * *',
      cronNextAt: Date.parse('2026-01-01T08:00:00Z'),
    });

    await service.updateSettings({ runAt: iso(now + 60_000) });
    advance(3 * 24 * HOUR); // the runner was down for days: one catch-up run
    expect(await service.claimRun()).toBe(true);
    expect(await service.claimRun()).toBe(false);
  });

  it('starts nothing while off, nor what was missed while off', async () => {
    await service.updateSettings({
      prompt: 'p',
      cron: '0 8 * * *',
      runAt: iso(START + 60_000),
    });
    advance(HOUR);
    expect(await service.claimRun()).toBe(false);

    await service.updateSettings({ enabled: true });
    expect(await service.claimRun()).toBe(false);
    expect((await service.getSettings()).runAt).toBeNull();
  });

  it('changes only the given fields, and clears a slot with null', async () => {
    await service.updateSettings({
      prompt: 'p',
      cron: '0 8 * * *',
      runAt: iso(START + HOUR),
    });
    await service.updateSettings({ cron: null });
    expect(await service.getSettings()).toMatchObject({
      prompt: 'p',
      cron: null,
      cronNextAt: null,
      runAt: START + HOUR,
    });
  });

  it.each([
    { cron: '*/5 * * * * *' }, // seconds field
    { cron: '@daily' },
    { cron: '99 * * * *' },
    { cron: '0 0 31 2 *' }, // never happens
    { runAt: '2026-01-01T09:00:00' }, // no offset
    { runAt: '2026-01-01T07:00:00Z' }, // past
    { runAt: 'tomorrow' },
    { enabled: true }, // no prompt
  ])('rejects %j and saves nothing', async (patch) => {
    await expect(service.updateSettings(patch)).rejects.toMatchObject({
      status: 400,
    });
    expect(await db.getRepository(AgentSettingsEntity).count()).toBe(0);
  });
});
