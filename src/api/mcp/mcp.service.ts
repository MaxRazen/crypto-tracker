import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync, ValidationError } from 'class-validator';
import modeConfig, { ModeConfig } from '../../config/mode.config';
import { AgentPrincipal } from '../../auth/agent-auth.guard';
import { AgentScope } from '../../auth/agent-token.entity';
import { RuleService } from '../../rule/rule.service';
import { Rule, isRuleActivationAction } from '../../rule/rule.types';
import { OrderService } from '../../order/order.service';
import { AgentPolicyService } from '../../order/agent-policy.service';
import { AgentService, NOTE_MAX_LENGTH } from '../../agent/agent.service';
import { MAX_ENTRIES, renderPrompt } from '../../agent/prompt-template';
import orderConfig, { OrderConfig } from '../../order/order.config';
import { ActivityService } from '../../activity/activity.service';
import { ActivityKind } from '../../activity/activity.entity';
import { NotificationService } from '../../notification/notification.service';
import { StrategyEngineService } from '../../strategy/strategy-engine.service';
import { MaWatcherEngineService } from '../../ma-watcher/ma-watcher-engine.service';
import { TIMEFRAMES } from '../../data-provider/data-provider.types';
import { ApiOrdersService } from '../orders/api.orders.service';
import { PlaceOrderDto } from '../orders/dto/place-order.dto';
import { ApiAccountService } from '../account/api.account.service';
import { MarketQueryService } from './market-query.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A protocol-level failure (unknown tool, unknown method), as opposed to a tool that ran and failed. */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

type Tool = {
  name: string;
  scope: AgentScope;
  /** Write tools require a `reason`, obey the kill switch and are audited */
  write?: boolean;
  /** Changes nothing at all (lets clients auto-approve) */
  readOnly?: boolean;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: any, agent: AgentPrincipal) => Promise<unknown> | unknown;
};

// ─── JSON Schema fragments ────────────────────────────────────────────────────

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const str = (description: string) => ({ type: 'string', description });
const PAIR = str('Trading pair as BASE-QUOTE, e.g. SOL-USDT');
const UID = str('Rule uid');
const SINCE = {
  type: ['number', 'string'],
  description: 'Unix time in milliseconds, or an ISO datetime',
};
const toMs = (since: unknown): number | undefined =>
  Number(since) || Date.parse(String(since)) || undefined;
const REASON = str(
  'Why you are doing this. Stored in the audit log and sent to the owner.',
);
const ACTIVATORS = {
  type: 'array',
  minItems: 1,
  description: 'Conditions. ALL must match for the rule to trigger.',
  items: obj(
    {
      type: str(
        '"price", or an indicator with a period: sma, ema, rsi, wma, dema, tema, trima, kama — e.g. "rsi(14)"',
      ),
      side: { enum: ['lte', 'gte'] },
      value: str('Threshold as a numeric string'),
      timeframe: { enum: TIMEFRAMES },
    },
    ['type', 'side', 'value', 'timeframe'],
  ),
};
const ACTIONS = {
  type: 'array',
  minItems: 1,
  description: 'What happens when the rule triggers.',
  items: obj(
    {
      type: {
        enum: [
          'buy',
          'sell',
          'activate',
          'deactivate',
          'notification',
          'alert',
          'run_agent',
        ],
      },
      context: {
        type: 'object',
        description:
          'buy/sell: {type: "market"|"limit", price?: string (required for limit), quantity: {type: "fixed"|"percent", value: string}}. ' +
          'activate/deactivate: {ruleUid: string}. notification/alert: {channel: "telegram"}. run_agent: {}.',
      },
    },
    ['type', 'context'],
  ),
};
const RULE_FIELDS = {
  pair: PAIR,
  activators: ACTIVATORS,
  actions: ACTIONS,
  active: { type: 'boolean', description: 'Whether the rule is armed' },
  note: str('Free-text note kept on the rule'),
};
const NEW_RULE = obj({ uid: UID, ...RULE_FIELDS }, [
  'uid',
  'pair',
  'activators',
  'actions',
]);
const ORDER_FIELDS = {
  pair: PAIR,
  side: { enum: ['buy', 'sell'] },
  type: { enum: ['market', 'limit'] },
  price: str('Limit price as a numeric string. Required for limit orders.'),
  quantity: obj(
    {
      type: { enum: ['fixed', 'percent'] },
      value: str(
        'fixed: amount of the base asset. percent: share of the free balance (quote for buy, base for sell).',
      ),
    },
    ['type', 'value'],
  ),
};
const ORDER_REQUIRED = ['pair', 'side', 'type', 'quantity'];

export const MCP_INSTRUCTIONS = `Crypto Tracker: review and manage trading rules and orders on a spot exchange account.

Start every run with get_overview: it returns the mode, your limits, balances, positions, open orders, active rules, what happened since your last run, when you run next and the latest notes from you and the owner. End a run with write_note so the next run knows what you were doing.

Runs
- You are started on a schedule set by the owner. Use schedule_run when you need to come back at a specific time, or a rule with a run_agent action to come back when the market reaches a condition. The switch that turns scheduled runs on or off belongs to the owner.

Rules
- A rule watches one pair. When ALL its activators match it triggers once, runs its actions and deactivates itself (one-shot). Re-arm it with set_rule_active.
- Activators compare a live value with a threshold: type "price" or an indicator like "rsi(14)" / "ema(50)" on closed candles of the given timeframe; side "lte" or "gte".
- Actions: buy / sell (places an order), activate / deactivate (arms or disarms another rule — use this to chain rules), notification / alert (messages the owner), run_agent (starts you about a minute later, or about 10 minutes later if you are already running; get_prompt then says which rule fired).
- Pairs are written BASE-QUOTE (SOL-USDT). Prices and quantities are strings. A fixed quantity is in the base asset; a percent quantity is a share of the free balance.
- Use validate_rule before create_rule / update_rule: it reports errors and whether the rule would trigger right now.
- update_rule needs the updatedAt you last read, so you cannot overwrite a change the owner made in the meantime.
- Locked rules are the owner's: you cannot change or delete them. A rule you create, update or activate becomes yours (source "agent") and its orders count against your limits.

Orders and limits
- The server enforces the limits shown in get_overview (pair allowlist, max notional per order, max open orders, kill switch). They also apply to orders placed later by your rules. Use preview_order to see the resolved quantity, notional and verdict before place_order.
- A refusal starts with "denied:" and says which limit was hit. Do not retry a denied action unchanged.
- Outside live mode (see get_overview.mode) nothing is sent to the exchange: place_order returns a dry-run result.
- Every write needs a short, specific reason. It is logged and sent to the owner.`;

@Injectable()
export class McpService {
  private readonly tools: Tool[];

  constructor(
    private readonly ruleService: RuleService,
    private readonly orderService: OrderService,
    private readonly policy: AgentPolicyService,
    private readonly apiOrders: ApiOrdersService,
    private readonly apiAccount: ApiAccountService,
    private readonly market: MarketQueryService,
    private readonly activity: ActivityService,
    private readonly agentService: AgentService,
    private readonly notifications: NotificationService,
    private readonly strategyEngine: StrategyEngineService,
    private readonly maWatcherEngine: MaWatcherEngineService,
    @Inject(modeConfig.KEY) private readonly mode: ModeConfig,
    @Inject(orderConfig.KEY) private readonly orderConfig: OrderConfig,
  ) {
    this.tools = this.buildTools();
  }

  /** Tools outside the token's scopes are not listed at all. */
  list(agent: AgentPrincipal) {
    return this.tools
      .filter((t) => agent.scopes.includes(t.scope))
      .map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: { readOnlyHint: !!t.readOnly, openWorldHint: false },
      }));
  }

  async call(name: string, args: any, agent: AgentPrincipal): Promise<unknown> {
    const tool = this.tools.find(
      (t) => t.name === name && agent.scopes.includes(t.scope),
    );
    if (!tool) throw new RpcError(-32602, `Unknown tool: ${name}`);
    if (!tool.write) return tool.run(args, agent);

    let outcome: 'ok' | 'denied' | 'error' = 'ok';
    let result: any;
    let error: string | undefined;
    try {
      if (typeof args.reason !== 'string' || !args.reason.trim()) {
        throw new BadRequestException('reason is required');
      }
      if (!this.policy.limits.enabled) {
        throw new ForbiddenException(
          'denied: agent writes are switched off (AGENT_ENABLED)',
        );
      }
      result = await tool.run(args, agent);
      // An order refused by a limit comes back as a failed order, not an exception
      if (result?.denied || result?.status === 'failed') {
        outcome = 'denied';
        error = result.denied ?? result.errorMessage;
      }
      return result;
    } catch (err) {
      error = errorText(err);
      outcome = err instanceof ForbiddenException ? 'denied' : 'error';
      throw err;
    } finally {
      await this.activity.log('agent_action', {
        actor: agent.name,
        ref: name,
        data: { args, outcome, error, result },
      });
      void this.notifications.notify(
        `Agent ${agent.name}: ${name} → ${outcome}${error ? ` (${error})` : ''}\n${args.reason ?? ''}`,
      );
    }
  }

  // ─── helpers ────────────────────────────────────────────────────────────────

  private async getRule(uid: unknown): Promise<Rule> {
    // An undefined uid would make the repository return the first rule
    if (typeof uid !== 'string' || !uid) {
      throw new BadRequestException('uid is required');
    }
    const rule = await this.ruleService.getRule(uid);
    if (!rule) throw new NotFoundException(`rule "${uid}" not found`);
    return rule;
  }

  private async getEditableRule(uid: unknown): Promise<Rule> {
    const rule = await this.getRule(uid);
    if (rule.locked) {
      throw new ForbiddenException(
        `denied: rule "${uid}" is locked by the owner`,
      );
    }
    return rule;
  }

  private toAgentRule(r: any): Rule {
    return {
      uid: r?.uid,
      pair: r?.pair,
      activators: r?.activators,
      actions: r?.actions,
      active: r?.active ?? false,
      note: r?.note,
      market: 'binance',
      fetchType: 'ws',
      activatedAt: null,
      deadlines: [],
      source: 'agent',
      locked: false,
    };
  }

  /** Shape errors first; if the shape is fine, what the agent limits say. */
  private async ruleErrors(rule: Rule): Promise<string[]> {
    const errors = await this.ruleService.validate(rule);
    if (errors.length) return errors;

    const { pairs } = this.policy.limits;
    if (!pairs.includes(rule.pair)) {
      errors.push(
        `denied: pair ${rule.pair} is not in the allowlist (${pairs.join(', ') || 'empty'})`,
      );
    }

    const all = await this.ruleService.getAllRules();
    for (const action of rule.actions) {
      if (!isRuleActivationAction(action)) continue;
      const target = all.find((r) => r.uid === action.context.ruleUid);
      if (!target || target.uid === rule.uid) continue;
      const denied = this.policy.checkRuleSwitch(action.type, target);
      if (denied) errors.push(denied);
    }

    return errors;
  }

  private async assertRule(rule: Rule): Promise<void> {
    const errors = await this.ruleErrors(rule);
    if (!errors.length) return;
    throw errors.some((e) => e.startsWith('denied:'))
      ? new ForbiddenException(errors)
      : new BadRequestException(errors);
  }

  private orderDto(args: any): PlaceOrderDto {
    const dto = plainToInstance(PlaceOrderDto, args ?? {});
    const messages = (e: ValidationError): string[] => [
      ...Object.values(e.constraints ?? {}),
      ...(e.children ?? []).flatMap(messages),
    ];
    const errors = validateSync(dto, { whitelist: true }).flatMap(messages);
    if (errors.length) throw new BadRequestException(errors);
    return dto;
  }

  private async overview(sinceArg: unknown) {
    const since = toMs(sinceArg) ?? Date.now() - DAY_MS;
    const [balances, local, rules, openOrders, activity, notes, schedule] =
      await Promise.all([
        // The exchange being unreachable should not hide everything else
        this.apiAccount
          .balance({})
          .then((b) => b.assets as unknown)
          .catch((err) => ({ error: err.message })),
        this.apiOrders.listInternalOrders({ status: ['new', 'pending'] }),
        this.ruleService.getAllRules(),
        this.policy.openOrders(),
        this.activity.find({
          since,
          kinds: [
            'rule_triggered',
            'order_status',
            'rule_edit',
            'agent_action',
          ],
          limit: 50,
        }),
        this.agentService.listNotes(6),
        this.agentService.getSchedule(),
      ]);
    const active = rules.filter((r) => r.active);

    return {
      serverTime: new Date().toISOString(),
      now: Date.now(),
      mode: this.mode.isLiveMode
        ? 'live'
        : this.mode.isPlaneMode
          ? 'plane'
          : 'idle',
      ordersAreDryRun: !this.mode.isLiveMode,
      limits: {
        ...this.policy.limits,
        openOrders,
        activeAgentRules: active.filter((r) => r.source === 'agent').length,
      },
      balances,
      positions: local.positions,
      openOrders: local.orders,
      activeRules: active.map((r) => ({
        uid: r.uid,
        pair: r.pair,
        source: r.source,
        locked: r.locked,
        note: r.note,
        when: r.activators.map(
          (a) => `${a.type} ${a.side} ${a.value} [${a.timeframe}]`,
        ),
        then: r.actions.map((a) => a.type),
      })),
      inactiveRules: rules.length - active.length,
      // Read-only for now: the agent cannot change these
      strategies: this.strategyEngine.getSnapshots(),
      maWatchers: this.maWatcherEngine.getSnapshots(),
      activitySince: since,
      activity,
      notes,
      schedule,
    };
  }

  // ─── tools ──────────────────────────────────────────────────────────────────

  private buildTools(): Tool[] {
    return [
      {
        name: 'get_overview',
        scope: 'read',
        readOnly: true,
        description:
          'Call this first in every run. Mode, your limits, balances, open positions and orders, active rules (compact), activity since a timestamp (default: last 24h), the last 6 notes from you and the owner, your schedule and the server time.',
        inputSchema: obj({ since: SINCE }),
        run: ({ since }) => this.overview(since),
      },
      {
        name: 'list_rules',
        scope: 'read',
        readOnly: true,
        description:
          'All rules with full activators and actions, optionally filtered.',
        inputSchema: obj({
          status: { enum: ['active', 'inactive'] },
          pair: PAIR,
        }),
        run: async ({ status, pair }) =>
          (await this.ruleService.getAllRules()).filter(
            (r) =>
              (!pair || r.pair === pair) &&
              (!status || r.active === (status === 'active')),
          ),
      },
      {
        name: 'get_rule',
        scope: 'read',
        readOnly: true,
        description:
          'One rule with its updatedAt (needed by update_rule) and its recent triggers.',
        inputSchema: obj({ uid: UID }, ['uid']),
        run: async ({ uid }) => ({
          ...(await this.getRule(uid)),
          triggers: await this.activity.find({
            kinds: ['rule_triggered'],
            ref: uid,
            limit: 10,
          }),
        }),
      },
      {
        name: 'list_orders',
        scope: 'read',
        readOnly: true,
        description:
          'Orders. source "local" (default): orders this app placed, with their status, source and notional, plus open positions; default window is the last 7 days. source "exchange": the order history on the exchange for one pair (pair required), optionally with a performance summary.',
        inputSchema: obj({
          source: { enum: ['local', 'exchange'] },
          pair: PAIR,
          status: {
            type: 'array',
            items: { type: 'string' },
            description:
              'local: new, pending, completed, cancelled, failed. exchange: open, closed, canceled, expired, rejected.',
          },
          since: SINCE,
          performance: {
            type: 'boolean',
            description:
              'exchange only. Assumes a 0.1% fee per trade; profit counts only what was both bought and sold since the given time.',
          },
        }),
        run: async ({ source, pair, status, since, performance }) => {
          if (source !== 'exchange') {
            return this.apiOrders.listInternalOrders({
              pair,
              status,
              since: toMs(since) ?? Date.now() - 7 * DAY_MS,
            });
          }
          const result = await this.apiOrders.listExchangeOrders({
            pair,
            status,
            since: toMs(since),
            computePerformance: performance === true,
          });
          // `info` is the raw exchange payload: large and redundant
          return {
            ...result,
            orders: result.orders.map((o) => ({ ...o, info: undefined })),
          };
        },
      },
      {
        name: 'get_market_snapshot',
        scope: 'read',
        readOnly: true,
        description:
          'For up to 10 pairs at once: last price, 24h change, high, low and volume, plus the current value of the requested indicators (same calculation the rule engine uses, on closed candles).',
        inputSchema: obj(
          {
            pairs: { type: 'array', items: PAIR, minItems: 1, maxItems: 10 },
            indicators: {
              type: 'array',
              maxItems: 10,
              items: obj(
                {
                  type: str('e.g. "rsi(14)", "ema(50)", "sma(200)"'),
                  timeframe: { enum: TIMEFRAMES },
                },
                ['type', 'timeframe'],
              ),
            },
          },
          ['pairs'],
        ),
        run: ({ pairs, indicators = [] }) => {
          if (
            !Array.isArray(pairs) ||
            !pairs.length ||
            pairs.length > 10 ||
            !Array.isArray(indicators) ||
            indicators.length > 10
          ) {
            throw new BadRequestException(
              'pairs must be 1-10 pairs and indicators at most 10 items',
            );
          }
          return Promise.all(
            pairs.map(async (pair) => {
              const t = await this.market.ticker(pair);
              const values = await Promise.all(
                indicators.map(async (i) => [
                  `${i?.type}@${i?.timeframe}`,
                  await this.market.indicator(pair, i?.type, i?.timeframe),
                ]),
              );
              return {
                pair,
                last: t.last,
                change24hPct: t.percentage,
                high24h: t.high,
                low24h: t.low,
                quoteVolume24h: t.quoteVolume,
                indicators: Object.fromEntries(values),
              };
            }),
          );
        },
      },
      {
        name: 'get_candles',
        scope: 'read',
        readOnly: true,
        description:
          'OHLCV candles for one pair and timeframe, oldest first, as compact rows. Up to 500 (default 100).',
        inputSchema: obj(
          {
            pair: PAIR,
            timeframe: { enum: TIMEFRAMES },
            limit: { type: 'number', minimum: 1, maximum: 500 },
          },
          ['pair', 'timeframe'],
        ),
        run: async ({ pair, timeframe, limit }) => {
          const candles = (await this.market.candles(pair, timeframe)).slice(
            -Math.min(Math.max(Number(limit) || 100, 1), 500),
          );
          return {
            columns: ['timestamp', 'open', 'high', 'low', 'close', 'volume'],
            lastCandleIsForming: candles.at(-1)?.isClosed === false,
            candles: candles.map((c) => [
              c.timestamp,
              c.open,
              c.high,
              c.low,
              c.close,
              c.volume,
            ]),
          };
        },
      },
      {
        name: 'get_indicators',
        scope: 'read',
        readOnly: true,
        description:
          'History of up to 10 indicators for one pair and timeframe, oldest first, as compact rows on closed candles (timestamps match get_candles). Use it for trends and crossings; get_market_snapshot has the current values only. null: not enough candles for that period. limit is the number of rows, up to 500 (default 100).',
        inputSchema: obj(
          {
            pair: PAIR,
            timeframe: { enum: TIMEFRAMES },
            indicators: {
              type: 'array',
              minItems: 1,
              maxItems: 10,
              items: str(
                'name(period), name one of sma, ma (same as sma), ema, rsi, wma, dema, tema, trima, kama — e.g. "sma(25)"',
              ),
            },
            limit: { type: 'number', minimum: 1, maximum: 500 },
          },
          ['pair', 'timeframe', 'indicators'],
        ),
        run: async ({ pair, timeframe, indicators, limit }) => {
          if (
            !Array.isArray(indicators) ||
            !indicators.length ||
            indicators.length > 10
          ) {
            throw new BadRequestException('indicators must be 1-10 items');
          }
          const rows = await this.market.indicatorSeries(
            pair,
            indicators,
            timeframe,
          );
          return {
            columns: ['timestamp', ...indicators],
            rows: rows.slice(-Math.min(Math.max(Number(limit) || 100, 1), 500)),
          };
        },
      },
      {
        name: 'get_activity',
        scope: 'read',
        readOnly: true,
        description:
          'What happened, newest first: rule triggers, order status changes and fills, rule edits by the owner, and your own actions (with outcome). "journal" holds notes from before write_note existed.',
        inputSchema: obj({
          since: SINCE,
          kinds: {
            type: 'array',
            items: {
              enum: [
                'rule_triggered',
                'order_status',
                'rule_edit',
                'agent_action',
                'journal',
              ],
            },
          },
          limit: { type: 'number', maximum: 500 },
        }),
        run: ({ since, kinds, limit }) =>
          this.activity.find({
            since: toMs(since),
            kinds: Array.isArray(kinds)
              ? (kinds.filter((k) => typeof k === 'string') as ActivityKind[])
              : undefined,
            limit: Number(limit) || undefined,
          }),
      },
      {
        name: 'validate_rule',
        scope: 'read',
        readOnly: true,
        description:
          'Checks a rule without saving it: shape errors, your limits, and each activator evaluated against live data (would it trigger now?).',
        inputSchema: obj({ rule: NEW_RULE }, ['rule']),
        run: async ({ rule: r }) => {
          const rule = this.toAgentRule(r);
          const errors = await this.ruleErrors(rule);
          const shapeIsValid = !errors.some((e) => !e.startsWith('denied:'));
          const activators = shapeIsValid
            ? await this.market
                .evaluate(rule.pair, rule.activators)
                .catch((err) => ({ error: err.message }))
            : undefined;
          return {
            valid: errors.length === 0,
            errors,
            wouldTriggerNow: Array.isArray(activators)
              ? activators.every((a) => a.matched)
              : undefined,
            activators,
          };
        },
      },
      {
        name: 'create_rule',
        scope: 'rules:write',
        write: true,
        description:
          'Create a rule (inactive unless active: true). Same checks as validate_rule.',
        inputSchema: obj({ rule: NEW_RULE, reason: REASON }, [
          'rule',
          'reason',
        ]),
        run: async ({ rule: r }) => {
          const rule = this.toAgentRule(r);
          await this.assertRule(rule);
          if (await this.ruleService.getRule(rule.uid)) {
            throw new ConflictException(
              `rule "${rule.uid}" already exists; use update_rule`,
            );
          }
          await this.ruleService.saveRule(rule);
          return this.ruleService.getRule(rule.uid);
        },
      },
      {
        name: 'update_rule',
        scope: 'rules:write',
        write: true,
        description:
          'Change some fields of a rule; fields you leave out stay as they are. Pass the updatedAt from get_rule / list_rules. The rule becomes yours (source "agent").',
        inputSchema: obj(
          {
            uid: UID,
            updatedAt: str('The updatedAt you last read for this rule'),
            patch: obj(RULE_FIELDS),
            reason: REASON,
          },
          ['uid', 'updatedAt', 'patch', 'reason'],
        ),
        run: async ({ uid, updatedAt, patch: p }) => {
          const before = await this.getEditableRule(uid);
          if (
            new Date(updatedAt).getTime() !==
            new Date(before.updatedAt).getTime()
          ) {
            throw new ConflictException(
              `rule "${uid}" changed since you read it (updatedAt is now ${new Date(before.updatedAt).toISOString()}); read it again and retry`,
            );
          }
          const patch: Partial<Rule> = { source: 'agent' };
          for (const key of [
            'pair',
            'activators',
            'actions',
            'active',
            'note',
          ] as const) {
            if (p?.[key] !== undefined) (patch as any)[key] = p[key];
          }
          await this.assertRule({ ...before, ...patch });
          await this.ruleService.updateRule(uid, patch);
          return { before, after: await this.ruleService.getRule(uid) };
        },
      },
      {
        name: 'set_rule_active',
        scope: 'rules:write',
        write: true,
        description:
          'Arm or disarm a rule without touching its definition. Arming a rule makes it yours (source "agent").',
        inputSchema: obj(
          { uid: UID, active: { type: 'boolean' }, reason: REASON },
          ['uid', 'active', 'reason'],
        ),
        run: async ({ uid, active }) => {
          if (typeof active !== 'boolean') {
            throw new BadRequestException('active must be true or false');
          }
          const rule = await this.getEditableRule(uid);
          const patch: Partial<Rule> = active
            ? { active: true, source: 'agent' }
            : { active: false };
          if (active) await this.assertRule({ ...rule, ...patch });
          await this.ruleService.updateRule(uid, patch);
          return this.ruleService.getRule(uid);
        },
      },
      {
        name: 'delete_rule',
        scope: 'rules:write',
        write: true,
        description:
          'Delete one of your own rules (source "agent"). Other rules can only be deactivated.',
        inputSchema: obj({ uid: UID, reason: REASON }, ['uid', 'reason']),
        run: async ({ uid }) => {
          const rule = await this.getEditableRule(uid);
          if (rule.source !== 'agent') {
            throw new ForbiddenException(
              `denied: rule "${uid}" is not an agent rule; deactivate it instead`,
            );
          }
          await this.ruleService.deleteRule(uid);
          return { deleted: rule };
        },
      },
      {
        name: 'preview_order',
        scope: 'read',
        readOnly: true,
        description:
          'Resolves an order without placing it: price, quantity after lot-size rounding, notional, and "denied" with the reason if a limit would refuse it.',
        inputSchema: obj(ORDER_FIELDS, ORDER_REQUIRED),
        run: (args) =>
          this.orderService.previewOrder(
            this.orderDto({ ...args, clientOrderId: 'preview' }),
            'agent',
          ),
      },
      {
        name: 'place_order',
        scope: 'orders:write',
        write: true,
        description:
          'Place a market or limit order. Returns the order: status "pending" means it is on the exchange (with an errorMessage: the exchange has not confirmed it yet, do not place it again), "failed" comes with errorMessage. Outside live mode returns a dry-run result and places nothing. Repeating a clientOrderId returns the first order instead of placing another.',
        inputSchema: obj(
          {
            clientOrderId: str(
              'Your own unique id for this order (idempotency key), e.g. "sol-dip-2026-12-20"',
            ),
            ...ORDER_FIELDS,
            reason: REASON,
          },
          ['clientOrderId', ...ORDER_REQUIRED, 'reason'],
        ),
        run: (args) =>
          this.orderService.placeManualOrder(this.orderDto(args), 'agent'),
      },
      {
        name: 'cancel_order',
        scope: 'orders:write',
        write: true,
        description:
          'Cancel an open order (uid from get_overview.openOrders or list_orders) on the exchange and locally.',
        inputSchema: obj({ uid: str('Order uid'), reason: REASON }, [
          'uid',
          'reason',
        ]),
        run: ({ uid }) => {
          if (typeof uid !== 'string' || !uid) {
            throw new BadRequestException('uid is required');
          }
          return this.orderService.cancelOrder(uid);
        },
      },
      {
        name: 'get_prompt',
        scope: 'read',
        readOnly: true,
        description:
          'The instructions the owner wrote for your scheduled runs. Only the owner can change them. triggeredBy, when present, lists the rules with a run_agent action that fired since the previous run: rule uid, pair, conditions, price and time (unix ms).',
        inputSchema: obj({}),
        run: async () => {
          const { prompt, runTriggers, previousRunAt } =
            await this.agentService.getSettings();
          const uses = (name: string) =>
            new RegExp(`{{\\s*${name}:`, 'i').test(prompt);
          return {
            prompt: renderPrompt(prompt, {
              now: new Date(),
              lastRunAt: previousRunAt,
              stake: this.orderConfig.stake,
              balances: uses('balance')
                ? await this.apiAccount
                    .balance({})
                    .then((b) => b.assets)
                    .catch(() => null)
                : [],
              notes: uses('activity')
                ? await this.agentService.listNotes(MAX_ENTRIES)
                : [],
              events: uses('event_log')
                ? await this.activity.find({ limit: MAX_ENTRIES })
                : [],
            }),
            triggeredBy: runTriggers ?? undefined,
          };
        },
      },
      {
        name: 'write_note',
        scope: 'read',
        description:
          'Leave a note for your next run and the owner (what you are watching, what you plan to revisit). get_overview returns the last 6.',
        inputSchema: obj(
          { note: { type: 'string', maxLength: NOTE_MAX_LENGTH } },
          ['note'],
        ),
        run: ({ note }) => {
          if (
            typeof note !== 'string' ||
            !note.trim() ||
            note.length > NOTE_MAX_LENGTH
          ) {
            throw new BadRequestException(
              `note must be 1-${NOTE_MAX_LENGTH} characters`,
            );
          }
          return this.agentService.addNote(note.trim(), 'agent');
        },
      },
      {
        name: 'schedule_run',
        scope: 'read',
        write: true,
        description:
          'Schedule your next run. runAt adds a single extra run and replaces the previous runAt; prefer it. cron replaces the recurring schedule the owner relies on. Returns the resulting schedule; with enabled: false the owner has switched runs off and nothing will start.',
        inputSchema: obj(
          {
            runAt: str(
              'One-off run: ISO datetime with an offset, e.g. 2026-12-28T15:00:00Z',
            ),
            cron: str(
              'Recurring runs: 5-field cron expression in UTC, e.g. "0 8 * * *"',
            ),
            reason: REASON,
          },
          ['reason'],
        ),
        run: async ({ runAt, cron }) => {
          const given = [runAt, cron].filter((v) => v !== undefined);
          if (
            !given.length ||
            given.some((v) => typeof v !== 'string' || !v.trim())
          ) {
            throw new BadRequestException(
              'pass runAt, cron or both, as non-empty strings',
            );
          }
          await this.agentService.updateSettings({ runAt, cron });
          return this.agentService.getSchedule();
        },
      },
    ];
  }
}

export function errorText(err: any): string {
  const message = err?.response?.message ?? err?.message ?? String(err);
  return Array.isArray(message) ? message.join('; ') : String(message);
}
