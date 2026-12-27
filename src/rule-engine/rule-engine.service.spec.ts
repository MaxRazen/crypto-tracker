import { Logger } from '@nestjs/common';
import { AgentPolicyService } from '../order/agent-policy.service';
import { Rule, RuleAction } from '../rule/rule.types';
import { RuleEngineService } from './rule-engine.service';

const rule = (uid: string, overrides: Partial<Rule> = {}): Rule =>
  ({
    uid,
    active: false,
    source: 'agent',
    locked: false,
    ...overrides,
  }) as Rule;

const switchRule = (
  ruleUid: string,
  type: 'activate' | 'deactivate' = 'activate',
) => ({ type, context: { ruleUid } }) as RuleAction;

/** Fires `firing` against the stored rules; returns their state and the logged denials. */
async function fire(firing: Rule, stored: Rule[], maxActiveRules = 10) {
  const activity = { log: jest.fn() };
  const ruleService = {
    getAllRules: async () => stored.map((r) => ({ ...r })),
    updateRule: async (uid: string, patch: Partial<Rule>) => {
      Object.assign(
        stored.find((r) => r.uid === uid),
        patch,
      );
    },
  };
  const engine: any = new RuleEngineService(
    ruleService as any,
    null,
    null,
    null,
    { emitRuleActivation: jest.fn() } as any,
    new AgentPolicyService({ maxActiveRules } as any, null),
    activity as any,
    { isIdleMode: false, isPlaneMode: false, isLiveMode: true },
  );
  engine.dispatchActions(firing, 100, 1);
  await engine.switches;
  return {
    active: stored.filter((r) => r.active).map((r) => r.uid),
    denied: activity.log.mock.calls.map(([, entry]) => entry.data.error),
  };
}

describe('RuleEngineService: rules switching other rules', () => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  it('lets an agent rule arm another agent rule', async () => {
    const res = await fire(rule('a', { actions: [switchRule('b')] }), [
      rule('b'),
    ]);
    expect(res).toEqual({ active: ['b'], denied: [] });
  });

  it.each([
    ['arm a rule locked since', switchRule('b'), { locked: true }, 'locked'],
    [
      'disarm a rule locked since',
      switchRule('b', 'deactivate'),
      { locked: true, active: true },
      'locked',
    ],
    [
      'arm a rule that is not an agent rule',
      switchRule('b'),
      { source: 'manual' as const },
      'not an agent rule',
    ],
    ['arm a deleted rule', switchRule('gone'), {}, 'does not exist'],
  ])('does not let an agent rule %s', async (_name, action, target, error) => {
    const b = rule('b', target);
    const res = await fire(rule('a', { actions: [action] }), [b]);
    expect(b.active).toBe(!!(target as Partial<Rule>).active);
    expect(res.denied).toEqual([expect.stringContaining(error)]);
  });

  it('keeps chains within the active-rule cap, one switch at a time', async () => {
    const res = await fire(
      rule('a', { actions: [switchRule('b'), switchRule('c')] }),
      [rule('a'), rule('b'), rule('c')],
      1,
    );
    expect(res.active).toEqual(['b']);
    expect(res.denied).toEqual([expect.stringContaining('limit is 1')]);
  });

  it('does not restrict rules of the owner', async () => {
    const res = await fire(
      rule('a', { source: 'manual', actions: [switchRule('b')] }),
      [rule('b', { locked: true, source: 'manual' })],
      0,
    );
    expect(res).toEqual({ active: ['b'], denied: [] });
  });
});
