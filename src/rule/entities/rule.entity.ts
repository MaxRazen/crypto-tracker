import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { RuleActivator, RuleAction } from '../rule.types';

@Entity('rules')
export class RuleEntity {
  @PrimaryColumn()
  uid: string;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  @Column({ nullable: true })
  activatedAt: Date | null;

  @Column()
  pair: string;

  @Column({ type: 'text' })
  market: string;

  @Column({ type: 'text' })
  fetchType: string;

  @Column('json')
  activators: RuleActivator[];

  @Column('json')
  actions: RuleAction[];

  @Column('json', { default: '[]' })
  deadlines: string;

  @Column({ type: 'text', default: 'manual' })
  source: 'manual' | 'agent';

  @Column({ type: 'boolean', default: false })
  locked: boolean;

  @Column({ type: 'text', nullable: true })
  note?: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
