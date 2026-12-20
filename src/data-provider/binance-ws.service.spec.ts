import { EventEmitter } from 'events';
import { Logger } from '@nestjs/common';
import { KlineEvent } from './data-provider.types';

/**
 * Minimal stand-in for `ws`: records instances, lets tests drive events.
 * Mirrors the real library where it matters: aborting a CONNECTING socket
 * emits 'error' (which throws if nobody listens), close/terminate emit
 * 'close' asynchronously.
 */
class MockWebSocket extends EventEmitter {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readyState = MockWebSocket.CONNECTING;
  constructor(public url: string) {
    super();
    MockWebSocket.instances.push(this);
  }

  // test helpers
  serverOpen() {
    this.readyState = MockWebSocket.OPEN;
    this.emit('open');
  }
  serverKline(close: string, symbol = 'BTCUSDT', interval = '1m') {
    const k = { t: 0, s: symbol, i: interval, o: '1', h: '1', l: '1' };
    const data = { e: 'kline', k: { ...k, c: close, v: '1', x: false } };
    this.emit('message', Buffer.from(JSON.stringify({ stream: 's', data })));
  }
  serverPing() {
    this.emit('ping', Buffer.alloc(0));
  }
  serverClose(code = 1006) {
    this.readyState = MockWebSocket.CLOSED;
    this.emit('close', code, Buffer.from(''));
  }

  close = jest.fn(() => this.abortOrClose());
  terminate = jest.fn(() => this.abortOrClose());

  private abortOrClose() {
    if (this.readyState === MockWebSocket.CONNECTING) {
      // ws: abortHandshake → emitErrorAndClose
      this.emit(
        'error',
        new Error('closed before the connection was established'),
      );
    }
    this.readyState = MockWebSocket.CLOSED;
    setImmediate(() => this.emit('close', 1006, Buffer.from('')));
  }
}

jest.mock('ws', () => ({ __esModule: true, default: MockWebSocket }));

// Imported after the mock is registered
import { BinanceWsService } from './binance-ws.service';

const STREAMS = ['btcusdt@kline_1m', 'ethusdt@kline_1h'];
const live = () =>
  MockWebSocket.instances.filter((s) => s.readyState !== MockWebSocket.CLOSED);
const latest = () =>
  MockWebSocket.instances[MockWebSocket.instances.length - 1];

describe('BinanceWsService', () => {
  let service: BinanceWsService;
  let events: KlineEvent[];

  beforeEach(() => {
    jest.useFakeTimers();
    for (const level of ['log', 'warn', 'error', 'debug'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
    MockWebSocket.instances = [];
    service = new BinanceWsService();
    events = [];
    service.subscribe(STREAMS).subscribe((e) => events.push(e));
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('connects to the combined stream URL and emits parsed klines', () => {
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(latest().url).toBe(
      'wss://stream.binance.com:9443/stream?streams=btcusdt@kline_1m/ethusdt@kline_1h',
    );
    latest().serverOpen();
    latest().serverKline('42.5');
    expect(events).toEqual([
      {
        wsSymbol: 'btcusdt',
        timeframe: '1m',
        candle: expect.objectContaining({ close: 42.5, isClosed: false }),
      },
    ]);
  });

  it('reconnects with the same streams after the server closes (e.g. 24h limit)', () => {
    const first = latest();
    first.serverOpen();
    first.serverKline('1');
    first.serverClose(1006);

    jest.advanceTimersByTime(1_000);
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(latest().url).toBe(first.url);

    latest().serverOpen();
    latest().serverKline('2');
    expect(events.map((e) => e.candle.close)).toEqual([1, 2]);
  });

  it('never gives up and caps the backoff at 30s', () => {
    for (let i = 0; i < 40; i++) {
      latest().serverClose(1006); // handshake keeps failing
      jest.advanceTimersByTime(30_000);
    }
    expect(MockWebSocket.instances).toHaveLength(41);

    // a successful connection with data resets the backoff to 1s
    latest().serverOpen();
    latest().serverKline('1');
    latest().serverClose(1006);
    jest.advanceTimersByTime(999);
    expect(MockWebSocket.instances).toHaveLength(41);
    jest.advanceTimersByTime(1);
    expect(MockWebSocket.instances).toHaveLength(42);
  });

  it('keeps backing off when the server accepts then drops without data', () => {
    latest().serverOpen();
    latest().serverClose(1006);
    jest.advanceTimersByTime(1_000); // attempt 1 → 1s
    latest().serverOpen();
    latest().serverClose(1006);
    jest.advanceTimersByTime(1_999); // attempt 2 → 2s
    expect(MockWebSocket.instances).toHaveLength(2);
    jest.advanceTimersByTime(1);
    expect(MockWebSocket.instances).toHaveLength(3);
  });

  it('terminates a silent (half-open) socket and reconnects', () => {
    const first = latest();
    first.serverOpen();
    first.serverKline('1');

    // no frames at all — TCP never reports the dead peer
    jest.advanceTimersByTime(50_000);
    expect(first.terminate).not.toHaveBeenCalled();
    jest.advanceTimersByTime(10_000);
    expect(first.terminate).toHaveBeenCalled();

    jest.advanceTimersByTime(1_000);
    expect(MockWebSocket.instances).toHaveLength(2);
    latest().serverOpen();
    latest().serverKline('2');
    expect(events.map((e) => e.candle.close)).toEqual([1, 2]);
  });

  it('treats server pings as liveness', () => {
    latest().serverOpen();
    for (let i = 0; i < 10; i++) {
      jest.advanceTimersByTime(20_000);
      latest().serverPing();
    }
    expect(latest().terminate).not.toHaveBeenCalled();
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('times out a handshake that never completes', () => {
    jest.advanceTimersByTime(70_000);
    expect(MockWebSocket.instances[0].terminate).toHaveBeenCalled();
    jest.advanceTimersByTime(1_000);
    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it('updateStreams while CONNECTING does not throw (ws emits error on abort)', () => {
    expect(latest().readyState).toBe(MockWebSocket.CONNECTING);
    expect(() => service.updateStreams(['solusdt@kline_5m'])).not.toThrow();
    jest.runOnlyPendingTimers(); // flush the old socket's async 'close'
    expect(live()).toHaveLength(1);
    expect(latest().url).toContain('solusdt@kline_5m');
  });

  it('a replaced socket is closed and its late events are ignored', () => {
    const first = latest();
    first.serverOpen();
    service.subscribe(['solusdt@kline_5m']);
    expect(first.close).toHaveBeenCalled();
    expect(live()).toHaveLength(1);

    first.serverKline('99');
    first.emit('close', 1006, Buffer.from(''));
    jest.advanceTimersByTime(30_000);
    expect(events).toHaveLength(0);
    expect(MockWebSocket.instances).toHaveLength(2); // no reconnect from the old one
  });

  it('stops reconnecting once the stream set is emptied or the module is destroyed', () => {
    latest().serverOpen();
    service.updateStreams([]);
    jest.advanceTimersByTime(120_000);
    expect(MockWebSocket.instances).toHaveLength(1);

    service.updateStreams(STREAMS);
    latest().serverOpen();
    service.onModuleDestroy();
    latest().serverClose(1006);
    jest.advanceTimersByTime(120_000);
    expect(MockWebSocket.instances).toHaveLength(2);
  });
});
