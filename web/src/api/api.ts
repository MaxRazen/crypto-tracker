import type {
  BalanceDto,
  BalanceResponseDto,
  CreateRuleDto,
  ListExchangeOrdersDto,
  ListExchangeOrdersResponseDto,
  ListInternalOrdersDto,
  ListInternalOrdersResponseDto,
  UpdateRuleDto,
} from './gen/types.gen';
import type {
  CreateStrategyPayload,
  StrategyParams,
  StrategySnapshot,
  UpdateStrategyPayload,
} from '../Strategy/strategy.types';
import type {
  AgentNote,
  AgentRunLog,
  AgentScope,
  AgentSettings,
  CreatedAgentToken,
  UpdateAgentSettingsPayload,
} from '../Agent/agent.types';
import type {
  CreateMaWatcherPayload,
  MaWatcherSnapshot,
  UpdateMaWatcherPayload,
} from '../MaWatcher/ma-watcher.types';

const TOKEN_KEY = 'access_token';

function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(url, { ...options, headers });

  if (response.status === 401) {
    clearToken();
    if (url !== '/api/auth/login') {
      window.location.reload();
    }
    throw new Error('UNAUTHORIZED');
  }

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body?.message ?? `HTTP ${response.status}`);
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  async login(username: string, password: string) {
    const data = await request<{ access_token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setToken(data.access_token);
    return data;
  },

  logout() {
    clearToken();
  },

  isAuthenticated(): boolean {
    return !!getToken();
  },

  orders: {
    exchangeOrdersList(dto: ListExchangeOrdersDto): Promise<ListExchangeOrdersResponseDto> {
      return request('/api/orders/exchange/list', { method: 'POST', body: JSON.stringify(dto) });
    },
    internalOrdersList(dto: ListInternalOrdersDto): Promise<ListInternalOrdersResponseDto> {
      return request('/api/orders/internal/list', { method: 'POST', body: JSON.stringify(dto) });
    },
  },

  candles: {
    /** Oldest first: [timestamp (ms), open, high, low, close, volume] */
    list(pair: string, timeframe: string, before?: number): Promise<number[][]> {
      const page = before === undefined ? '' : `&before=${before}`;
      return request(`/api/candles/${pair}?timeframe=${timeframe}${page}`);
    },
  },

  account: {
    balance(dto: BalanceDto = {}): Promise<BalanceResponseDto> {
      return request('/api/account/balance', { method: 'POST', body: JSON.stringify(dto) });
    },
  },

  rules: {
    list(): Promise<Array<Record<string, unknown>>> {
      return request('/api/rules');
    },
    get(uid: string): Promise<unknown> {
      return request(`/api/rules/${uid}`);
    },
    create(rule: CreateRuleDto): Promise<unknown> {
      return request('/api/rules', { method: 'POST', body: JSON.stringify(rule) });
    },
    update(uid: string, rule: UpdateRuleDto): Promise<unknown> {
      return request(`/api/rules/${uid}`, { method: 'PATCH', body: JSON.stringify(rule) });
    },
    delete(uid: string): Promise<void> {
      return request(`/api/rules/${uid}`, { method: 'DELETE' });
    },
  },

  strategy: {
    list(): Promise<StrategySnapshot[]> {
      return request('/api/strategy');
    },
    defaults(): Promise<StrategyParams> {
      return request('/api/strategy/defaults');
    },
    create(payload: CreateStrategyPayload): Promise<StrategySnapshot> {
      return request('/api/strategy', { method: 'POST', body: JSON.stringify(payload) });
    },
    update(pair: string, payload: UpdateStrategyPayload): Promise<StrategySnapshot> {
      return request(`/api/strategy/${pair}`, { method: 'PATCH', body: JSON.stringify(payload) });
    },
    delete(pair: string): Promise<void> {
      return request(`/api/strategy/${pair}`, { method: 'DELETE' });
    },
  },

  maWatcher: {
    list(): Promise<MaWatcherSnapshot[]> {
      return request('/api/ma-watcher');
    },
    create(payload: CreateMaWatcherPayload): Promise<MaWatcherSnapshot> {
      return request('/api/ma-watcher', { method: 'POST', body: JSON.stringify(payload) });
    },
    update(pair: string, payload: UpdateMaWatcherPayload): Promise<MaWatcherSnapshot> {
      return request(`/api/ma-watcher/${pair}`, { method: 'PATCH', body: JSON.stringify(payload) });
    },
    delete(pair: string): Promise<void> {
      return request(`/api/ma-watcher/${pair}`, { method: 'DELETE' });
    },
  },

  agent: {
    settings(): Promise<AgentSettings> {
      return request('/api/agent');
    },
    updateSettings(payload: UpdateAgentSettingsPayload): Promise<AgentSettings> {
      return request('/api/agent', { method: 'PATCH', body: JSON.stringify(payload) });
    },
    notes(): Promise<AgentNote[]> {
      return request('/api/agent/notes');
    },
    addNote(note: string): Promise<AgentNote> {
      return request('/api/agent/notes', { method: 'POST', body: JSON.stringify({ note }) });
    },
    updateNote(id: number, note: string): Promise<void> {
      return request(`/api/agent/notes/${id}`, { method: 'PATCH', body: JSON.stringify({ note }) });
    },
    deleteNote(id: number): Promise<void> {
      return request(`/api/agent/notes/${id}`, { method: 'DELETE' });
    },
    runLogs(): Promise<AgentRunLog[]> {
      return request('/api/agent/run-logs');
    },
    createToken(name: string, scopes: AgentScope[]): Promise<CreatedAgentToken> {
      return request('/api/auth/agent-tokens', {
        method: 'POST',
        body: JSON.stringify({ name, scopes }),
      });
    },
  },
};
