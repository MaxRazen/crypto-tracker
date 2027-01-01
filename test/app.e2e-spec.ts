// Must be set before AppModule is imported: config is read at module load
process.env.MODE = 'idle';
process.env.DB_URL = ':memory:';
process.env.JWT_SECRET = 'e2e-secret';
// admin / e2e-password, from `yarn auth:hash admin`
process.env.WEB_AUTH =
  'admin:cf248955ba3c9e7096e3ddd8fe0c8a43:4c64d02726c3965ac18025d4deff555bb86b277ed932fcdd2469238e9574fe1a';
process.env.BINANCE_API_KEY = 'x';
process.env.BINANCE_API_SECRET = 'x';
process.env.AGENT_ENABLED = 'true';
process.env.AGENT_PAIRS = 'SOL-USDT';
process.env.AGENT_MAX_ORDER_NOTIONAL = '100';
process.env.ORDER_STAKE = '250';

import { execFile } from 'child_process';
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from './../src/app.module';
import { ExchangeService } from './../src/exchange/exchange.service';
import { EventService } from './../src/event/event.service';

const fakeExchange = {
  loadMarkets: async () => ({}),
  markets: { 'SOL/USDT': { limits: { amount: { min: 0.01, max: 1000 } } } },
  amountToPrecision: (_symbol: string, amount: number) => String(amount),
  parseTimeframe: () => 3600,
  fetchTicker: async () => ({ last: 100, percentage: 1 }),
  fetchOHLCV: async () =>
    Array.from({ length: 60 }, (_, i) => [i * 3_600_000, 100, 101, 99, 100, 5]),
};
const exchangeService = {
  registerExchange: () => undefined,
  market: fakeExchange,
  getExchange: () => fakeExchange,
  getTicker: fakeExchange.fetchTicker,
  getBalance: async () => ({
    USDT: { free: 1000, used: 0, total: 1000 },
    SOL: { free: 5, used: 0, total: 5 },
  }),
};

const rule = (overrides: Record<string, unknown> = {}) => ({
  uid: 'r1',
  pair: 'SOL-USDT',
  activators: [{ type: 'price', side: 'lte', value: '90', timeframe: '1h' }],
  actions: [{ type: 'notification', context: { channel: 'telegram' } }],
  ...overrides,
});

describe('App (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let webToken: string;
  let rpcId = 0;

  const web = (method: 'get' | 'post' | 'patch' | 'delete', url: string) =>
    http[method](url).set('Authorization', `Bearer ${webToken}`);

  const mintToken = async (scopes: string[]) =>
    (
      await web('post', '/api/auth/agent-tokens')
        .send({ name: 'e2e', scopes })
        .expect(201)
    ).body as { token: string; jti: string };

  const rpc = (token: string, method: string, params?: unknown) =>
    http
      .post('/mcp')
      .set('Authorization', `Bearer ${token}`)
      .send({ jsonrpc: '2.0', id: ++rpcId, method, params });

  /** Calls a tool and returns { isError, data } with the JSON payload parsed. */
  const tool = async (token: string, name: string, args: unknown = {}) => {
    const res = await rpc(token, 'tools/call', {
      name,
      arguments: args,
    }).expect(200);
    const text: string = res.body.result.content[0].text;
    return {
      isError: !!res.body.result.isError,
      data: res.body.result.isError ? text : JSON.parse(text),
    };
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ExchangeService)
      .useValue(exchangeService)
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    http = request(app.getHttpServer());

    const login = await http
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'e2e-password' })
      .expect(200);
    webToken = login.body.access_token;
  });

  afterAll(() => app.close());

  it('rejects every /api route without a token', async () => {
    const routes: { path: string; method: string }[] = app
      .getHttpAdapter()
      .getInstance()
      ._router.stack.filter((layer: any) =>
        layer.route?.path.startsWith('/api'),
      )
      .flatMap((layer: any) =>
        Object.keys(layer.route.methods).map((method) => ({
          path: layer.route.path,
          method,
        })),
      )
      .filter((r: any) => r.path !== '/api/auth/login');

    expect(routes.length).toBeGreaterThan(15);
    for (const { path, method } of routes) {
      const res = await http[method](path.replace(/:\w+/g, 'x'));
      expect([path, method, res.status]).toEqual([path, method, 401]);
    }
  });

  it('validates rules over REST and updates them partially', async () => {
    await web('post', '/api/rules')
      .send(
        rule({
          uid: 'bad',
          market: 'binance',
          activators: [{ type: 'price', side: 'lte', value: '1' }],
        }),
      )
      .expect(400);

    await web('post', '/api/rules')
      .send(rule({ uid: 'human', market: 'binance', locked: true }))
      .expect(201);
    // The WebUI sends only { active } to toggle a rule
    await web('patch', '/api/rules/human')
      .send({ active: true, status: 'echoed' })
      .expect(200);

    const saved = (await web('get', '/api/rules/human').expect(200)).body;
    expect(saved).toMatchObject({
      active: true,
      locked: true,
      source: 'manual',
    });
    expect(saved.activators).toHaveLength(1);
    await web('patch', '/api/rules/human').send({ active: false }).expect(200);
  });

  it('keeps web and agent tokens apart', async () => {
    const { token } = await mintToken(['read']);

    await http
      .get('/api/rules')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    await rpc(webToken, 'tools/list').expect(401);
    await http
      .post('/mcp')
      .send({ jsonrpc: '2.0', id: 1, method: 'ping' })
      .expect(401);
    await http.get('/mcp').expect(405);
  });

  it('speaks MCP and lists only the tools the token is scoped for', async () => {
    const { token } = await mintToken(['read']);

    const init = await rpc(token, 'initialize', {
      protocolVersion: '2025-06-18',
    }).expect(200);
    expect(init.body.result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
    });
    await http
      .post('/mcp')
      .set('Authorization', `Bearer ${token}`)
      .send({ jsonrpc: '2.0', method: 'notifications/initialized' })
      .expect(202);

    const names = (
      await rpc(token, 'tools/list').expect(200)
    ).body.result.tools.map((t: any) => t.name);
    expect(names).toContain('get_overview');
    expect(names).toContain('write_note');
    expect(names).not.toContain('create_rule');
    expect(names).not.toContain('place_order');

    const denied = await rpc(token, 'tools/call', {
      name: 'place_order',
      arguments: {},
    });
    expect(denied.body.error.code).toBe(-32602);
    expect((await rpc(token, 'nope')).body.error.code).toBe(-32601);
  });

  it('lets a full-scope agent work within the limits, and logs it', async () => {
    const { token, jti } = await mintToken([
      'read',
      'rules:write',
      'orders:write',
    ]);
    const reason = 'e2e';

    // Rules
    expect(
      (await tool(token, 'validate_rule', { rule: rule() })).data,
    ).toMatchObject({
      valid: true,
      wouldTriggerNow: false,
    });
    expect((await tool(token, 'create_rule', { rule: rule() })).data).toContain(
      'reason',
    );
    const created = await tool(token, 'create_rule', { rule: rule(), reason });
    expect(created.data).toMatchObject({
      uid: 'r1',
      source: 'agent',
      active: false,
    });

    const offList = await tool(token, 'create_rule', {
      rule: rule({ uid: 'r2', pair: 'BTC-USDT' }),
      reason,
    });
    expect(offList).toMatchObject({ isError: true });
    expect(offList.data).toContain('allowlist');

    const armsHuman = await tool(token, 'create_rule', {
      rule: rule({
        uid: 'r3',
        actions: [{ type: 'activate', context: { ruleUid: 'human' } }],
      }),
      reason,
    });
    expect(armsHuman.data).toContain('locked');

    const stale = await tool(token, 'update_rule', {
      uid: 'r1',
      updatedAt: '2000-01-01T00:00:00Z',
      patch: { note: 'x' },
      reason,
    });
    expect(stale.data).toContain('changed since you read it');
    const updated = await tool(token, 'update_rule', {
      uid: 'r1',
      updatedAt: created.data.updatedAt,
      patch: { note: 'watching' },
      reason,
    });
    expect(updated.data.after).toMatchObject({
      note: 'watching',
      pair: 'SOL-USDT',
    });
    expect(updated.data.after.activators).toHaveLength(1);

    for (const name of ['set_rule_active', 'delete_rule']) {
      const res = await tool(token, name, {
        uid: 'human',
        active: true,
        reason,
      });
      expect(res.data).toContain('locked');
    }
    expect(
      (await tool(token, 'delete_rule', { uid: 'r1', reason })).isError,
    ).toBe(false);

    // Market data
    const snapshot = await tool(token, 'get_market_snapshot', {
      pairs: ['SOL-USDT'],
      indicators: [{ type: 'sma(10)', timeframe: '1h' }],
    });
    expect(snapshot.data[0]).toMatchObject({
      last: 100,
      indicators: { 'sma(10)@1h': 100 },
    });
    expect(
      (
        await tool(token, 'get_candles', {
          pair: 'SOL-USDT',
          timeframe: '1h',
          limit: 5,
        })
      ).data.candles,
    ).toHaveLength(5);
    const indicators = (args: object) =>
      tool(token, 'get_indicators', {
        pair: 'SOL-USDT',
        timeframe: '1h',
        ...args,
      });
    expect(
      (await indicators({ indicators: ['sma(10)', 'ma(60)'], limit: 2 })).data,
    ).toEqual({
      columns: ['timestamp', 'sma(10)', 'ma(60)'],
      rows: [
        [58 * 3_600_000, 100, null],
        [59 * 3_600_000, 100, 100],
      ],
    });
    expect((await indicators({ indicators: ['macd(9)'] })).data).toContain(
      'name(period)',
    );

    // Orders: nothing is placed outside live mode, but the limits already answer
    const order = {
      pair: 'SOL-USDT',
      side: 'buy',
      type: 'market',
      quantity: { type: 'fixed', value: '0.5' },
    };
    expect((await tool(token, 'preview_order', order)).data).toMatchObject({
      notional: 50,
    });
    const placed = await tool(token, 'place_order', {
      ...order,
      clientOrderId: 'o1',
      reason,
    });
    expect(placed.data).toMatchObject({
      dryRun: true,
      mode: 'idle',
      notional: 50,
    });
    expect(placed.data.denied).toBeUndefined();
    const tooBig = await tool(token, 'place_order', {
      ...order,
      quantity: { type: 'fixed', value: '2' },
      clientOrderId: 'o2',
      reason,
    });
    expect(tooBig.data.denied).toContain('per-order limit');
    expect(
      (
        await tool(token, 'place_order', {
          ...order,
          type: 'limit',
          clientOrderId: 'o3',
          reason,
        })
      ).data,
    ).toContain('price');

    // Memory
    await tool(token, 'write_note', { note: 'revisit SOL' });
    const overview = (await tool(token, 'get_overview')).data;
    expect(overview).toMatchObject({ mode: 'idle', ordersAreDryRun: true });
    expect(overview.limits).toMatchObject({
      enabled: true,
      maxOrderNotional: 100,
      remaining24h: 300,
    });
    expect(overview.notes[0]).toMatchObject({
      note: 'revisit SOL',
      actor: 'agent',
    });
    const actions = (
      await tool(token, 'get_activity', { kinds: ['agent_action'] })
    ).data;
    expect(actions.map((a: any) => a.data.outcome)).toEqual(
      expect.arrayContaining(['ok', 'denied', 'error']),
    );
    expect(actions.every((a: any) => a.actor === 'e2e')).toBe(true);

    // Revocation is immediate
    await web('delete', `/api/auth/agent-tokens/${jti}`).expect(204);
    await rpc(token, 'ping').expect(401);
  });

  it('shares the prompt, notes and schedule between the admin and the agent', async () => {
    const { token } = await mintToken(['read']);
    const runner = (path: string) =>
      http
        .post(`/api/agent/runs/${path}`)
        .set('Authorization', `Bearer ${token}`);
    const reason = 'e2e';

    // Prompt: written by the admin, read by the agent
    await web('patch', '/api/agent').send({ enabled: true }).expect(400);
    await web('patch', '/api/agent')
      .send({ prompt: 'Review SOL', enabled: true, cron: '0 8 * * *' })
      .expect(200);
    expect((await tool(token, 'get_prompt')).data).toEqual({
      prompt: 'Review SOL',
    });

    // Placeholders: stored as written, filled in for the agent
    const template = '{{now}} | {{lastRun}} | {{balance:USDT}} | {{stake}}';
    const saved = await web('patch', '/api/agent')
      .send({ prompt: template })
      .expect(200);
    expect(saved.body.prompt).toBe(template);
    expect((await tool(token, 'get_prompt')).data.prompt).toMatch(
      /^\d{4}-\d\d-\d\dT[\d:.]+Z \| never \| 1000 \| 250$/,
    );
    // What {{lastRun}} renders to works as `since`; "never" means the default
    for (const [since, expected] of [
      ['2026-01-01T00:00:00.000Z', Date.parse('2026-01-01T00:00:00Z')],
      ['never', expect.closeTo(Date.now() - 86_400_000, -5)],
    ]) {
      expect(
        (await tool(token, 'get_overview', { since })).data.activitySince,
      ).toEqual(expected);
    }
    await web('patch', '/api/agent').send({ prompt: 'Review SOL' }).expect(200);

    // Notes
    await web('post', '/api/agent/notes').send({ note: '  ' }).expect(400);
    for (let i = 1; i <= 7; i++) {
      await web('post', '/api/agent/notes')
        .send({ note: `n${i}` })
        .expect(201);
    }
    const [newest, second] = (await web('get', '/api/agent/notes').expect(200))
      .body;
    expect(newest).toMatchObject({ note: 'n7', actor: 'user' });
    await web('patch', `/api/agent/notes/${newest.id}`)
      .send({ note: 'edited' })
      .expect(204);
    await web('patch', '/api/agent/notes/9999').send({ note: 'x' }).expect(404);
    await web('delete', `/api/agent/notes/${second.id}`).expect(204);
    const { notes } = (await tool(token, 'get_overview')).data;
    expect(notes.map((n: any) => n.note)).toEqual([
      'edited',
      'n5',
      'n4',
      'n3',
      'n2',
      'n1',
    ]);
    await web('patch', '/api/agent')
      .send({ prompt: '{{activity:2}}{{event_log:1}}' })
      .expect(200);
    expect((await tool(token, 'get_prompt')).data.prompt).toMatch(
      /^<activity>\n\S+Z user: edited\n\S+Z user: n5\n<\/activity><event_log>\n\S+Z \w+ by .+\n<\/event_log>$/,
    );
    await web('patch', '/api/agent').send({ prompt: 'Review SOL' }).expect(200);

    // Schedule
    expect((await tool(token, 'schedule_run', { reason })).isError).toBe(true);
    const runAt = Date.now() + 1000;
    const scheduled = await tool(token, 'schedule_run', {
      runAt: new Date(runAt).toISOString(),
      reason,
    });
    expect(scheduled.data).toMatchObject({
      enabled: true,
      cron: '0 8 * * *',
      runAt,
    });
    await runner('claim').expect(204);
    // A rule fires just before: the run already planned answers it
    const wake = rule({
      uid: 'wake',
      market: 'binance',
      actions: [{ type: 'run_agent', context: {} }],
    });
    await web('post', '/api/rules').send(wake).expect(201);
    app.get(EventService).emitRuleTriggered({
      rule: (await web('get', '/api/rules/wake').expect(200)).body,
      evaluations: [],
      price: 89,
      timestamp: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 1050));
    await runner('claim').expect(200);
    await runner('claim').expect(204);
    expect((await tool(token, 'get_prompt')).data).toEqual({
      prompt: 'Review SOL',
      triggeredBy: [
        {
          ruleUid: 'wake',
          pair: 'SOL-USDT',
          conditions: ['price lte 90 [1h]'],
          price: 89,
          at: 1,
        },
      ],
    });
    await runner('log')
      .type('form')
      .send({ exitCode: 0, output: '' })
      .expect(204);

    // A failed run
    await runner('log')
      .type('form')
      .send({ exitCode: 125, output: 'docker: no such image\n100% + é' })
      .expect(204);
    const logs = (await web('get', '/api/agent/run-logs').expect(200)).body;
    expect(logs).toEqual([
      expect.objectContaining({
        exitCode: 125,
        output: 'docker: no such image\n100% + é',
      }),
    ]);
    await http
      .get('/api/agent')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
  });

  it('run-agent.sh hands the rendered prompt to the container', async () => {
    const { token } = await mintToken(['read']);
    await web('patch', '/api/agent')
      .send({
        prompt: 'Stake {{stake}}\n"$HOME" é',
        enabled: true,
        runAt: new Date(Date.now() + 1000).toISOString(),
      })
      .expect(200);
    app.get(EventService).emitRuleTriggered({
      rule: rule({ actions: [{ type: 'run_agent', context: {} }] }) as any,
      evaluations: [],
      price: 89,
      timestamp: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 1050));

    await app.listen(0, '127.0.0.1');
    const dir = mkdtempSync(join(tmpdir(), 'run-agent-'));
    try {
      copyFileSync(
        join(__dirname, '../scripts/run-agent.sh'),
        join(dir, 'run-agent.sh'),
      );
      writeFileSync(
        join(dir, '.env'),
        `CRYPTO_TRACKER_URL=http://127.0.0.1:${app.getHttpServer().address().port}\nCRYPTO_TRACKER_TOKEN=${token}\nAGENT_IMAGE=image\n`,
      );
      writeFileSync(join(dir, 'docker'), '#!/bin/sh\ncat > stdin\n', {
        mode: 0o755,
      });
      await promisify(execFile)('bash', [join(dir, 'run-agent.sh')], {
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
      });
      const stdin = readFileSync(join(dir, 'stdin'), 'utf8');
      expect(stdin).toContain('\n\nStake 250\n"$HOME" é\n\ntriggeredBy: [');
      expect(stdin).toContain('"ruleUid":"r1"');
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
