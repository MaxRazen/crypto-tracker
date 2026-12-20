import { ref, reactive, readonly } from 'vue';
import { api } from '../api/api';
import type { StrategySignal, StrategySnapshot } from '../Strategy/strategy.types';
import type { MaCrossSignal, MaWatcherSnapshot } from '../MaWatcher/ma-watcher.types';

export type WsStatus = 'connecting' | 'open' | 'closed' | 'error';

export interface WsCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  isClosed: boolean;
}

export interface WsMarketUpdate {
  wsSymbol: string;
  timeframe: string;
  candle: WsCandle;
}

export interface WsRuleTriggered {
  rule: { uid: string; pair: string; market: string };
  price: number;
  timestamp: number;
}

export type WsMessageMap = {
  market_update: WsMarketUpdate;
  rule_triggered: WsRuleTriggered;
  strategy_update: StrategySnapshot;
  strategy_signal: StrategySignal;
  ma_watcher_update: MaWatcherSnapshot;
  ma_cross_signal: MaCrossSignal;
  heartbeat: { ts: number };
};

type Handler<T> = (data: T) => void;

// The server sends a `heartbeat` message every 30s (api.ws.gateway.ts) on top of market data.
// Browsers can't see protocol pings, so a socket that has been silent for longer than this is
// assumed dead (sleep/wake, network switch, proxy dropping it) even if it still reports OPEN.
const STALE_AFTER_MS = 75_000;
const WATCHDOG_INTERVAL_MS = 5_000;
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 15_000;

// Module-level singleton — one shared connection across all consumers
const status = ref<WsStatus>('closed');

// Reactive price map: wsSymbol → latest close price
// Components read from this directly via computed() — no subscribe/unsubscribe needed
const prices = reactive<Record<string, number>>({});

let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let watchdogTimer: ReturnType<typeof setInterval> | null = null;
let reconnectAttempts = 0;
let lastMessageAt = 0;
let refCount = 0;
let listenersAttached = false;

const handlers = new Map<string, Set<Handler<unknown>>>();

function getToken(): string | null {
  return localStorage.getItem('access_token');
}

function getWsUrl(token: string | null): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const base = `${proto}//${window.location.host}/api/ws`;
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

/**
 * The WS handshake rejects an expired JWT with a plain HTTP 401 that the browser
 * only reports as a generic close, so retrying would loop forever. Check `exp`
 * up front instead.
 */
export function isTokenExpired(token: string, now = Date.now()): boolean {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.exp === 'number' && payload.exp * 1000 <= now;
  } catch {
    return false; // not a decodable JWT — let the server decide
  }
}

function dispatch(raw: string): void {
  let msg: { type: string; data: unknown };
  try {
    msg = JSON.parse(raw) as { type: string; data: unknown };
  } catch {
    return;
  }

  // Update the reactive price map for market_update messages
  if (msg.type === 'market_update') {
    const data = msg.data as WsMarketUpdate;
    prices[data.wsSymbol] = data.candle.close;
  }

  // Notify any additional subscribers
  const hSet = handlers.get(msg.type);
  if (hSet) {
    hSet.forEach((h) => {
      h(msg.data);
    });
  }
}

function wanted(): boolean {
  return refCount > 0;
}

function clearReconnect(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

/** Forget the current socket: its late events are ignored from here on. */
function dropSocket(): void {
  const old = ws;
  ws = null;
  if (!old) return;
  old.onopen = null;
  old.onmessage = null;
  old.onerror = null;
  old.onclose = null;
  if (old.readyState === WebSocket.OPEN || old.readyState === WebSocket.CONNECTING) {
    old.close(1000);
  }
}

function openConnection(): void {
  clearReconnect();
  if (!wanted()) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  dropSocket();

  const token = getToken();
  if (token && isTokenExpired(token)) {
    // Same as a REST 401 (api.ts): drop the token and go back to the login screen
    status.value = 'closed';
    api.logout();
    window.location.reload();
    return;
  }

  const socket = new WebSocket(getWsUrl(token));
  ws = socket;
  status.value = 'connecting';
  lastMessageAt = Date.now();
  startWatchdog();

  socket.onopen = () => {
    if (ws !== socket) return;
    lastMessageAt = Date.now();
    status.value = 'open';
  };
  socket.onmessage = (e: MessageEvent<string>) => {
    if (ws !== socket) return;
    lastMessageAt = Date.now();
    reconnectAttempts = 0;
    dispatch(e.data);
  };
  socket.onerror = () => {
    if (ws !== socket) return;
    status.value = 'error';
  };
  socket.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    status.value = 'closed';
    // Reconnect whatever the close code was, as long as someone still needs the stream
    scheduleReconnect();
  };
}

function scheduleReconnect(): void {
  if (!wanted() || reconnectTimer) return;
  const delay = Math.min(RECONNECT_BASE_MS * 2 ** reconnectAttempts, RECONNECT_MAX_MS);
  reconnectAttempts++;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    openConnection();
  }, delay);
}

function isStale(): boolean {
  return Date.now() - lastMessageAt > STALE_AFTER_MS;
}

/** Replace a socket that looks dead right away (no waiting for its close event). */
function reconnectNow(): void {
  dropSocket();
  status.value = 'closed';
  reconnectAttempts = 0;
  openConnection();
}

function startWatchdog(): void {
  if (watchdogTimer) return;
  watchdogTimer = setInterval(() => {
    if (ws && isStale()) reconnectNow();
  }, WATCHDOG_INTERVAL_MS);
}

function stopWatchdog(): void {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}

// Timers are throttled in background tabs and frozen during sleep: re-check as soon as the
// page is visible / the network is back instead of waiting for the next tick.
function onWake(): void {
  if (!wanted()) return;
  if (document.visibilityState === 'hidden') return;
  const alive = ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING);
  if (!alive || isStale()) reconnectNow();
}

function attachWakeListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;
  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('online', onWake);
}

function detachWakeListeners(): void {
  if (!listenersAttached) return;
  listenersAttached = false;
  document.removeEventListener('visibilitychange', onWake);
  window.removeEventListener('online', onWake);
}

function closeConnection(): void {
  clearReconnect();
  stopWatchdog();
  detachWakeListeners();
  dropSocket();
  reconnectAttempts = 0;
  status.value = 'closed';
}

export function useWsStream() {
  function connect(): void {
    if (++refCount === 1) {
      attachWakeListeners();
      openConnection();
    }
  }

  function disconnect(): void {
    if (--refCount <= 0) {
      refCount = 0;
      closeConnection();
    }
  }

  function subscribe<K extends keyof WsMessageMap>(
    type: K,
    handler: Handler<WsMessageMap[K]>,
  ): void {
    if (!handlers.has(type)) {
      handlers.set(type, new Set());
    }
    handlers.get(type)?.add(handler as Handler<unknown>);
  }

  function unsubscribe<K extends keyof WsMessageMap>(
    type: K,
    handler: Handler<WsMessageMap[K]>,
  ): void {
    handlers.get(type)?.delete(handler as Handler<unknown>);
  }

  return {
    status: readonly(status),
    prices: readonly(prices),
    connect,
    disconnect,
    subscribe,
    unsubscribe,
  };
}
