import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Subject, Observable } from 'rxjs';
import WebSocket from 'ws';
import { Candle, KlineEvent } from './data-provider.types';

interface BinanceKlinePayload {
  stream: string;
  data: {
    e: string;
    E: number;
    s: string;
    k: {
      t: number;
      T: number;
      s: string;
      i: string;
      o: string;
      c: string;
      h: string;
      l: string;
      v: string;
      n: number;
      x: boolean;
      q: string;
      V: string;
      Q: string;
    };
  };
}

/**
 * One Binance combined-stream WebSocket for a set of kline streams.
 *
 * Self-healing:
 *   - Reconnects with capped exponential backoff after any close (Binance
 *     drops every connection at 24h; networks drop them whenever) and never
 *     gives up — the same stream set is resubscribed via the URL.
 *   - Liveness watchdog: Binance pings every ~20s and pushes kline updates
 *     every ~2s per stream. A socket with no frames for STALE_TIMEOUT_MS is
 *     treated as half-open (no TCP close ever arrives) and is terminated,
 *     which routes it into the normal reconnect path.
 *   - Only the current socket's events are acted on; replaced sockets are
 *     detached and their late events ignored.
 */
@Injectable()
export class BinanceWsService implements OnModuleDestroy {
  private readonly logger = new Logger(BinanceWsService.name);
  private readonly WS_BASE_URL = 'wss://stream.binance.com:9443/stream';

  private ws: WebSocket | null = null;
  private streams: string[] = [];
  private isDestroyed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private lastActivityAt = 0;

  private readonly BASE_RECONNECT_DELAY_MS = 1_000;
  private readonly MAX_RECONNECT_DELAY_MS = 30_000;
  /** Escalate the log level after this many consecutive failed attempts. */
  private readonly RECONNECT_ALERT_ATTEMPTS = 10;
  private readonly STALE_TIMEOUT_MS = 60_000;
  private readonly WATCHDOG_INTERVAL_MS = 10_000;

  private readonly klineUpdate$ = new Subject<KlineEvent>();

  /**
   * Subscribe to Binance kline streams via combined WebSocket.
   * Returns an Observable that emits parsed KlineEvents.
   * Replaces any existing connection.
   *
   * @param streams - Array of stream names, e.g. ['btcusdt@kline_1m', 'ethusdt@kline_1h']
   */
  subscribe(streams: string[]): Observable<KlineEvent> {
    if (streams.length === 0) {
      this.logger.warn('No streams to subscribe to');
      return this.klineUpdate$.asObservable();
    }

    this.logger.log(
      `Subscribing to ${streams.length} streams: ${streams.join(', ')}`,
    );
    this.updateStreams(streams);

    return this.klineUpdate$.asObservable();
  }

  /**
   * Disconnect and reconnect with a new set of streams.
   */
  updateStreams(streams: string[]): void {
    this.streams = [...streams];
    this.disconnect();
    this.reconnectAttempts = 0;
    if (this.streams.length > 0) {
      this.connect();
    }
  }

  onModuleDestroy() {
    this.isDestroyed = true;
    this.disconnect();
    this.klineUpdate$.complete();
  }

  private connect(): void {
    if (this.isDestroyed || this.streams.length === 0) return;
    // Never leave a previous socket alive behind the new one
    this.disconnect();

    const url = `${this.WS_BASE_URL}?streams=${this.streams.join('/')}`;
    this.logger.debug(`Connecting to ${url}`);

    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (err) {
      this.logger.error(`Failed to create WebSocket: ${err.message}`);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    this.markAlive();
    this.startWatchdog();

    const isCurrent = () => this.ws === ws;

    ws.on('open', () => {
      if (!isCurrent()) return;
      this.markAlive();
      this.logger.log(`WebSocket connected (${this.streams.length} streams)`);
    });

    ws.on('message', (data: WebSocket.RawData) => {
      if (!isCurrent()) return;
      this.markAlive();
      // Data is flowing: the connection is genuinely healthy
      this.reconnectAttempts = 0;
      try {
        this.logger.debug(`Received WS message: ${data.toString()}`);
        const payload = JSON.parse(data.toString()) as BinanceKlinePayload;

        if (payload.data?.e === 'kline') {
          const kline = this.parseKlinePayload(payload);
          this.klineUpdate$.next(kline);
        }
      } catch (err) {
        this.logger.warn(`Failed to parse WS message: ${err.message}`);
      }
    });

    // ws answers pings automatically (autoPong); just record liveness
    ws.on('ping', () => {
      if (isCurrent()) this.markAlive();
    });
    ws.on('pong', () => {
      if (isCurrent()) this.markAlive();
    });

    ws.on('close', (code: number, reason: Buffer) => {
      if (!isCurrent()) return;
      this.logger.warn(
        `WebSocket closed (code: ${code}, reason: ${reason.toString() || 'none'})`,
      );
      this.detach(ws);
      this.ws = null;
      this.stopWatchdog();
      this.scheduleReconnect();
    });

    ws.on('error', (err: Error) => {
      // 'close' always follows 'error'; reconnect is handled there
      if (isCurrent()) this.logger.error(`WebSocket error: ${err.message}`);
    });
  }

  private disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopWatchdog();

    const ws = this.ws;
    this.ws = null;
    if (!ws) return;

    this.detach(ws);
    if (ws.readyState === WebSocket.OPEN) {
      ws.close(1000, 'Client disconnect');
    } else if (ws.readyState === WebSocket.CONNECTING) {
      // close() during the handshake aborts it and emits 'error'
      ws.terminate();
    }
  }

  /**
   * Drop our listeners from a socket we are done with. A no-op 'error'
   * listener stays attached: ws emits 'error' when a CONNECTING socket is
   * aborted, and an EventEmitter 'error' with no listener crashes the process.
   */
  private detach(ws: WebSocket): void {
    ws.removeAllListeners();
    ws.on('error', () => undefined);
  }

  private scheduleReconnect(): void {
    if (this.isDestroyed || this.streams.length === 0) return;
    if (this.reconnectTimer) return;

    const delay = Math.min(
      this.BASE_RECONNECT_DELAY_MS * Math.pow(2, this.reconnectAttempts),
      this.MAX_RECONNECT_DELAY_MS,
    );
    this.reconnectAttempts++;

    const message = `Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts}, ${this.streams.length} streams)`;
    if (this.reconnectAttempts > this.RECONNECT_ALERT_ATTEMPTS) {
      this.logger.error(`${message} — exchange stream still down`);
    } else {
      this.logger.log(message);
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  // ─── liveness ────────────────────────────────────────────

  private markAlive(): void {
    this.lastActivityAt = Date.now();
  }

  private startWatchdog(): void {
    this.stopWatchdog();
    this.watchdogTimer = setInterval(
      () => this.checkLiveness(),
      this.WATCHDOG_INTERVAL_MS,
    );
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private checkLiveness(): void {
    const ws = this.ws;
    if (!ws) return;
    const silentMs = Date.now() - this.lastActivityAt;
    if (silentMs < this.STALE_TIMEOUT_MS) return;

    this.logger.warn(
      `No data from Binance for ${Math.round(silentMs / 1000)}s — dropping stale connection`,
    );
    this.detach(ws);
    this.ws = null;
    this.stopWatchdog();
    ws.terminate();
    this.scheduleReconnect();
  }

  private parseKlinePayload(payload: BinanceKlinePayload): KlineEvent {
    const k = payload.data.k;

    const candle: Candle = {
      timestamp: k.t,
      open: parseFloat(k.o),
      high: parseFloat(k.h),
      low: parseFloat(k.l),
      close: parseFloat(k.c),
      volume: parseFloat(k.v),
      isClosed: k.x,
    };

    return {
      wsSymbol: k.s.toLowerCase(),
      timeframe: k.i,
      candle,
    };
  }
}
