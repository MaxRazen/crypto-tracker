import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Output of a run whose container failed to start or exited with an error. */
@Entity('agent_run_logs')
export class AgentRunLogEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'bigint' })
  createdAt: number;

  @Column({ type: 'integer' })
  exitCode: number;

  @Column({ type: 'text' })
  output: string;
}
