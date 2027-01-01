/** All timestamps are unix ms. */
export interface AgentSettings {
  prompt: string;
  enabled: boolean;
  /** 5-field cron expression, UTC */
  cron: string | null;
  cronNextAt: number | null;
  /** One-off run on top of the cron */
  runAt: number | null;
  /** Run asked for by a rule with a run_agent action */
  ruleRunAt: number | null;
  lastRunAt: number | null;
}

export interface UpdateAgentSettingsPayload {
  prompt?: string;
  enabled?: boolean;
  cron?: string | null;
  /** ISO datetime with an offset */
  runAt?: string | null;
}

export interface AgentNote {
  id: number;
  note: string;
  actor: 'user' | 'agent';
  createdAt: number;
}

export type AgentScope = 'read' | 'rules:write' | 'orders:write';

export interface CreatedAgentToken {
  name: string;
  expiresAt: number;
  /** Returned once, never stored on the server */
  token: string;
}

export interface AgentRunLog {
  id: number;
  createdAt: number;
  exitCode: number;
  output: string;
}
