import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { OrderSource, Quantity } from '../order.types';

@Entity('orders')
export class OrderEntity {
  @PrimaryColumn()
  uid: string;

  @Column()
  pair: string;

  @Column()
  price: string;

  @Column({ type: 'text' })
  side: 'buy' | 'sell';

  @Column({ type: 'text' })
  type: 'market' | 'limit';

  @Column('json')
  quantity: Quantity;

  @Column({ nullable: true, type: 'bigint' })
  placedAt?: number;

  @Column({ nullable: true, type: 'bigint' })
  submittedAt?: number;

  @Column({ type: 'text', default: 'new' })
  status: 'new' | 'pending' | 'failed' | 'completed' | 'cancelled';

  @Column({ nullable: true, type: 'text' })
  errorMessage?: string;

  @Column({ nullable: true, type: 'text' })
  externalUid?: string;

  @Column({ nullable: true, type: 'text' })
  actionId?: string;

  @Column({ nullable: true, type: 'real' })
  filledQuantity?: number;

  @Column({ nullable: true, type: 'bigint' })
  completedAt?: number;

  @Column({ type: 'text', default: 'rule' })
  source: OrderSource;

  @Column({ nullable: true, type: 'real' })
  notional?: number;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
