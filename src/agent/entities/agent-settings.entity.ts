import { Column, Entity, PrimaryColumn } from 'typeorm';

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

  @Column({ type: 'bigint', nullable: true })
  lastRunAt: number | null;
}
