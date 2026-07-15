import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { StrategyMode, StrategyParams, StrategyState } from '../strategy.types';

@Entity('strategies')
export class StrategyEntity {
  @PrimaryColumn()
  pair: string;

  @Column({ type: 'boolean', default: false })
  enabled: boolean;

  @Column({ type: 'text', default: 'signal' })
  mode: StrategyMode;

  @Column('json')
  params: StrategyParams;

  @Column('json')
  state: StrategyState;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
