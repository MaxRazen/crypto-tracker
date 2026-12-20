import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Subscription } from 'rxjs';
import WebSocket, { WebSocketServer } from 'ws';
import { IncomingMessage } from 'http';
import { URL } from 'url';
import { EventService } from '../../event/event.service';
import { JwtPayload } from '../../auth/jwt.strategy';
import { WsOutboundMessage } from './ws.types';

type AuthedClient = WebSocket & { userId: string; isAlive: boolean };

@Injectable()
export class ApiWsGateway implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ApiWsGateway.name);
  private wss: WebSocketServer;
  private readonly subscriptions: Subscription[] = [];
  private heartbeat: NodeJS.Timeout;
  static readonly HEARTBEAT_INTERVAL_MS = 30_000;

  constructor(
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly jwtService: JwtService,
    private readonly eventService: EventService,
  ) {}

  onModuleInit() {
    const httpServer = this.httpAdapterHost.httpAdapter.getHttpServer();

    this.wss = new WebSocketServer({
      server: httpServer,
      path: '/api/ws',
      verifyClient: ({ req }, done) => this.verifyClient(req, done),
    });

    this.wss.on('connection', (ws: AuthedClient, req: IncomingMessage) => {
      const url = new URL(req.url!, `http://${req.headers.host}`);
      let payload: JwtPayload;
      try {
        payload = this.verifyWebToken(url.searchParams.get('token')!);
      } catch {
        // Token expired between verifyClient and here — a throw in this
        // listener would be an uncaught exception
        ws.close(1008, 'Invalid token');
        return;
      }
      ws.userId = payload.sub;
      ws.isAlive = true;

      ws.on('pong', () => {
        ws.isAlive = true;
      });
      ws.on('error', (err) =>
        this.logger.warn(`Client ${ws.userId} error: ${err.message}`),
      );

      this.logger.log(`Client connected: ${ws.userId}`);
    });

    this.subscribeToEvents();
    this.startHeartbeat();

    this.logger.log('WebSocket gateway active at /api/ws');
  }

  onModuleDestroy() {
    this.subscriptions.forEach((s) => s.unsubscribe());
    clearInterval(this.heartbeat);
    this.wss?.close();
  }

  private verifyClient(
    req: IncomingMessage,
    done: (result: boolean, code?: number, message?: string) => void,
  ) {
    const url = new URL(req.url!, `http://${req.headers.host}`);
    const token = url.searchParams.get('token');

    if (!token) return done(false, 401, 'Missing token');

    try {
      this.verifyWebToken(token);
      done(true);
    } catch {
      done(false, 401, 'Invalid token');
    }
  }

  /** Agent tokens are for /mcp only */
  private verifyWebToken(token: string): JwtPayload {
    const payload = this.jwtService.verify<JwtPayload>(token);
    if (payload.role === 'agent') throw new Error('Agent token');
    return payload;
  }

  private subscribeToEvents() {
    this.subscriptions.push(
      this.eventService.onMarketUpdate$.subscribe((data) =>
        this.broadcast({ type: 'market_update', data }),
      ),
      this.eventService.onRuleTriggered$.subscribe((data) =>
        this.broadcast({ type: 'rule_triggered', data }),
      ),
      this.eventService.onStrategyUpdate$.subscribe((data) =>
        this.broadcast({ type: 'strategy_update', data }),
      ),
      this.eventService.onStrategySignal$.subscribe((data) =>
        this.broadcast({ type: 'strategy_signal', data }),
      ),
      this.eventService.onMaWatcherUpdate$.subscribe((data) =>
        this.broadcast({ type: 'ma_watcher_update', data }),
      ),
      this.eventService.onMaCrossSignal$.subscribe((data) =>
        this.broadcast({ type: 'ma_cross_signal', data }),
      ),
    );
  }

  private broadcast(message: WsOutboundMessage) {
    const payload = JSON.stringify(message);
    this.wss.clients.forEach((ws) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(payload);
    });
  }

  /**
   * Protocol ping/pong lets the server drop dead clients. Browsers can't see
   * ping frames, so an app-level `heartbeat` message is sent as well: the
   * client treats a silent socket as dead and reconnects (useWsStream.ts).
   */
  private startHeartbeat() {
    this.heartbeat = setInterval(() => {
      const heartbeat = JSON.stringify({
        type: 'heartbeat',
        data: { ts: Date.now() },
      } satisfies WsOutboundMessage);
      (this.wss.clients as Set<AuthedClient>).forEach((ws) => {
        if (!ws.isAlive) return ws.terminate();
        ws.isAlive = false;
        ws.ping();
        if (ws.readyState === WebSocket.OPEN) ws.send(heartbeat);
      });
    }, ApiWsGateway.HEARTBEAT_INTERVAL_MS);
  }
}
