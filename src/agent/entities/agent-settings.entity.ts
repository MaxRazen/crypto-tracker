import { Column, Entity, PrimaryColumn } from 'typeorm';

/** A rule that asked for a run, as the agent sees it. */
export type AgentRunTrigger = {
  ruleUid: string;
  pair: string;
  /** Same wording as the rule card in the WebUI, e.g. "price lte 90 [1h]" */
  conditions: string[];
  price: number;
  /** Unix ms */
  at: number;
};

/** A single row (id 1). Timestamps are unix ms. */
@Entity('agent_settings')
export class AgentSettingsEntity {
  @PrimaryColumn()
  id: number;

  @Column({ type: 'text', default: '' })
  prompt: string;

  /** Whether scheduled runs start at all. Only the admin can change it. */
  @Column({ type: 'boolean', default: false })
  enabled: boolean;

  /** Recurring schedule: 5-field cron expression, UTC */
  @Column({ type: 'text', nullable: true })
  cron: string | null;

  @Column({ type: 'bigint', nullable: true })
  cronNextAt: number | null;

  /** One-off run, on top of the cron */
  @Column({ type: 'bigint', nullable: true })
  runAt: number | null;

  /** Run asked for by a rule. Apart from runAt, so neither overwrites the other */
  @Column({ type: 'bigint', nullable: true })
  ruleRunAt: number | null;

  /** Rules that fired since the last run started, for the next run */
  @Column({ type: 'simple-json', nullable: true })
  pendingTriggers: AgentRunTrigger[] | null;

  /** What the last started run was given */
  @Column({ type: 'simple-json', nullable: true })
  runTriggers: AgentRunTrigger[] | null;

  @Column({ type: 'bigint', nullable: true })
  lastRunAt: number | null;

  /** Start of the run before the last one: what a run in progress calls its last run */
  @Column({ type: 'bigint', nullable: true })
  previousRunAt: number | null;

  @Column({ type: 'bigint', nullable: true })
  lastFinishedAt: number | null;
}
