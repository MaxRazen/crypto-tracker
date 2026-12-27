import { DataSource } from 'typeorm';
import { EventService } from '../event/event.service';
import { RuleAction } from '../rule/rule.types';
import { AgentService } from './agent.service';
import { AgentNoteEntity } from './entities/agent-note.entity';
import { AgentRunLogEntity } from './entities/agent-run-log.entity';
import { AgentSettingsEntity } from './entities/agent-settings.entity';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.parse('2026-01-01T07:30:00Z');
const iso = (at: number) => new Date(at).toISOString();

describe('AgentService', () => {
  let db: DataSource;
  let service: AgentService;
  let events: EventService;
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
    events = new EventService();
    service = new AgentService(
      db.getRepository(AgentSettingsEntity),
      db.getRepository(AgentNoteEntity),
      db.getRepository(AgentRunLogEntity),
      events,
    );
    service.onModuleInit();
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
      previousRunAt: null,
      cronNextAt: Date.parse('2026-01-02T08:00:00Z'),
    });

    const firstRunAt = now;
    advance(24 * HOUR);
    expect(await service.claimRun()).toBe(true);
    expect((await service.getSettings()).previousRunAt).toBe(firstRunAt);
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

  describe('rules with a run_agent action', () => {
    const fire = async (...uids: string[]) => {
      for (const uid of uids) {
        events.emitRuleTriggered({
          rule: {
            uid,
            pair: 'SOL-USDT',
            activators: [
              { type: 'price', side: 'lte', value: '90', timeframe: '1h' },
            ],
            actions: [{ type: 'run_agent', context: {} }],
          } as any,
          evaluations: [],
          price: 89,
          timestamp: now,
        });
      }
      await (service as any).queue;
      return (await service.getSettings()).ruleRunAt;
    };
    const uids = async (key: 'pendingTriggers' | 'runTriggers') =>
      (await service.getSettings())[key]?.map((t) => t.ruleUid) ?? [];

    beforeEach(() => service.updateSettings({ prompt: 'p', enabled: true }));

    it('start a run in a minute and tell it why, once', async () => {
      // Both fire on the same tick
      expect(await fire('a', 'b')).toBe(START + MINUTE);
      expect(await service.claimRun()).toBe(false);

      advance(MINUTE);
      expect(await service.claimRun()).toBe(true);
      const s = await service.getSettings();
      expect(s).toMatchObject({ ruleRunAt: null, pendingTriggers: null });
      expect(s.runTriggers).toEqual([
        {
          ruleUid: 'a',
          pair: 'SOL-USDT',
          conditions: ['price lte 90 [1h]'],
          price: 89,
          at: START,
        },
        expect.objectContaining({ ruleUid: 'b' }),
      ]);

      await service.updateSettings({ runAt: iso(now + MINUTE) });
      advance(MINUTE);
      expect(await service.claimRun()).toBe(true);
      expect(await uids('runTriggers')).toEqual([]);
    });

    it.each([
      ['one-off', 5, null],
      ['one-off', 6, 1],
      ['cron', 5, null],
      ['cron', 6, 1],
    ])(
      'with a %s run %i min away, schedule their own at +%s min',
      async (slot, minutes, expected) => {
        const at = START + minutes * MINUTE;
        await service.updateSettings(
          slot === 'cron'
            ? { cron: `${new Date(at).getUTCMinutes()} * * * *` }
            : { runAt: iso(at) },
        );
        expect(await fire('a')).toBe(expected && START + expected * MINUTE);

        // The planned run stays, and whichever comes first gets the context
        expect(await service.getSettings()).toMatchObject(
          slot === 'cron' ? { cronNextAt: at } : { runAt: at },
        );
        advance((expected ?? minutes) * MINUTE);
        expect(await service.claimRun()).toBe(true);
        expect(await uids('runTriggers')).toEqual(['a']);
      },
    );

    it('wait 10 minutes while a run is in progress', async () => {
      await fire('a');
      advance(MINUTE);
      await service.claimRun();

      advance(MINUTE);
      const followUp = now + 10 * MINUTE;
      expect(await fire('b')).toBe(followUp);
      advance(MINUTE);
      expect(await fire('c')).toBe(followUp); // not pushed back
      expect(await uids('runTriggers')).toEqual(['a']);
      expect(await uids('pendingTriggers')).toEqual(['b', 'c']);

      // The running agent plans its own next run: the follow-up stays
      await service.updateSettings({ runAt: iso(now + HOUR) });
      expect((await service.getSettings()).ruleRunAt).toBe(followUp);
    });

    it.each([
      ['reported success', () => service.logRun(0, ''), 0],
      ['reported a failure', () => service.logRun(1, 'boom'), 1],
      ['never reported', async () => void advance(31 * MINUTE), 0],
    ])('are back to a minute after a run that %s', async (_n, end, logs) => {
      await fire('a');
      advance(MINUTE);
      await service.claimRun();
      advance(MINUTE);
      await end();
      expect(await fire('b')).toBe(now + MINUTE);
      expect(await service.listRunLogs()).toHaveLength(logs);
    });

    it('do nothing while runs are off, nor without the action', async () => {
      events.emitRuleTriggered({
        rule: { uid: 'n', actions: [{ type: 'alert' } as RuleAction] } as any,
        evaluations: [],
        price: 1,
        timestamp: now,
      });
      await service.updateSettings({ enabled: false });
      jest.spyOn((service as any).logger, 'warn').mockReturnValue(undefined);
      expect(await fire('a')).toBeNull();
      expect(await uids('pendingTriggers')).toEqual([]);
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
    { prompt: 'I have {{blance:USDT}}' }, // unknown placeholder
  ])('rejects %j and saves nothing', async (patch) => {
    await expect(service.updateSettings(patch)).rejects.toMatchObject({
      status: 400,
    });
    expect(await db.getRepository(AgentSettingsEntity).count()).toBe(0);
  });
});
