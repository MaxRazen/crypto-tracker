import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

export type AgentNoteActor = 'user' | 'agent';

/** Notes the admin and the agent leave for each other and for the next run. */
@Entity('agent_notes')
export class AgentNoteEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'text' })
  note: string;

  @Column({ type: 'text' })
  actor: AgentNoteActor;

  @Column({ type: 'bigint' })
  createdAt: number;
}
