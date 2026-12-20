import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('ma_watchers')
export class MaWatcherEntity {
  @PrimaryColumn()
  pair: string;

  @Column({ type: 'boolean', default: false })
  enabled: boolean;

  @Column('json')
  periods: [number, number, number];

  @Column('json')
  timeframes: string[];

  @Column({ type: 'text' })
  actionTimeframe: string;

  @Column({ type: 'text', nullable: true })
  buyRuleUid: string | null;

  @Column({ type: 'text', nullable: true })
  strongBuyRuleUid: string | null;

  @Column({ type: 'text', nullable: true })
  sellRuleUid: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
