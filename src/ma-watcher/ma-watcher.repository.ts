import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MaWatcherEntity } from './entities/ma-watcher.entity';
import { MaWatcherConfig } from './ma-watcher.types';

@Injectable()
export class MaWatcherRepository {
  constructor(
    @InjectRepository(MaWatcherEntity)
    private readonly repository: Repository<MaWatcherEntity>,
  ) {}

  async findAll(): Promise<MaWatcherConfig[]> {
    const entities = await this.repository.find();
    return entities.map((e) => this.toConfig(e));
  }

  async findOne(pair: string): Promise<MaWatcherConfig | null> {
    const entity = await this.repository.findOne({ where: { pair } });
    return entity ? this.toConfig(entity) : null;
  }

  async save(config: MaWatcherConfig): Promise<void> {
    const entity = this.repository.create(config);
    await this.repository.save(entity);
  }

  async update(pair: string, patch: Partial<MaWatcherConfig>): Promise<void> {
    await this.repository.update({ pair }, patch);
  }

  async delete(pair: string): Promise<void> {
    await this.repository.delete({ pair });
  }

  private toConfig(entity: MaWatcherEntity): MaWatcherConfig {
    return {
      pair: entity.pair,
      enabled: entity.enabled,
      periods: entity.periods,
      timeframes: entity.timeframes,
      actionTimeframe: entity.actionTimeframe,
      buyRuleUid: entity.buyRuleUid,
      strongBuyRuleUid: entity.strongBuyRuleUid,
      sellRuleUid: entity.sellRuleUid,
    };
  }
}
