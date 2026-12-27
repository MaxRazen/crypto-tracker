import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export type ActivityKind =
  | 'rule_triggered'
  | 'order_status'
  | 'rule_edit'
  | 'agent_action'
  | 'journal'; // no longer written, replaced by agent_notes; old rows stay readable

/** One log for everything a scheduled agent needs to catch up on: triggers, fills, edits and its own actions. */
@Entity('activity')
export class ActivityEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'bigint' })
  at: number;

  @Column({ type: 'text' })
  kind: ActivityKind;

  /** Who did it: 'web', 'engine', or the agent token name */
  @Column({ type: 'text', nullable: true })
  actor?: string;

  /** What it is about: rule uid, order uid or tool name */
  @Column({ type: 'text', nullable: true })
  ref?: string;

  @Column({ type: 'simple-json', nullable: true })
  data?: Record<string, unknown>;
}
