import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThanOrEqual, Repository } from 'typeorm';
import { Subscription } from 'rxjs';
import { EventService } from '../event/event.service';
import { ActivityEntity, ActivityKind } from './activity.entity';

@Injectable()
export class ActivityService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ActivityService.name);
  private subs: Subscription[] = [];

  constructor(
    @InjectRepository(ActivityEntity)
    private readonly repository: Repository<ActivityEntity>,
    private readonly eventService: EventService,
  ) {}

  onModuleInit() {
    this.subs = [
      this.eventService.onRuleTriggered$.subscribe((e) =>
        this.log('rule_triggered', {
          actor: 'engine',
          ref: e.rule.uid,
          data: {
            pair: e.rule.pair,
            price: e.price,
            evaluations: e.evaluations,
          },
        }),
      ),
      this.eventService.onOrderStatus$.subscribe((o) =>
        this.log('order_status', { actor: o.source, ref: o.uid, data: o }),
      ),
    ];
  }

  onModuleDestroy() {
    this.subs.forEach((s) => s.unsubscribe());
  }

  /** Never throws: a failed log write must not break the action it records. */
  async log(
    kind: ActivityKind,
    entry: Pick<ActivityEntity, 'actor' | 'ref' | 'data'>,
  ): Promise<void> {
    try {
      await this.repository.insert({ at: Date.now(), kind, ...entry });
    } catch (err) {
      this.logger.error(`Failed to log ${kind}: ${err.message}`);
    }
  }

  /** Newest first. */
  find(
    filter: {
      since?: number;
      kinds?: ActivityKind[];
      ref?: string;
      limit?: number;
    } = {},
  ): Promise<ActivityEntity[]> {
    return this.repository.find({
      where: {
        ...(filter.since !== undefined && {
          at: MoreThanOrEqual(filter.since),
        }),
        ...(filter.kinds?.length && { kind: In(filter.kinds) }),
        ...(filter.ref && { ref: filter.ref }),
      },
      order: { id: 'DESC' },
      take: Math.min(filter.limit || 100, 500),
    });
  }
}
