import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { StrategyEntity } from './entities/strategy.entity';
import { StrategyConfig, StrategyState } from './strategy.types';

@Injectable()
export class StrategyRepository {
  constructor(
    @InjectRepository(StrategyEntity)
    private readonly repository: Repository<StrategyEntity>,
  ) {}

  async findAll(): Promise<StrategyConfig[]> {
    const entities = await this.repository.find();
    return entities.map((e) => this.toConfig(e));
  }

  async findOne(pair: string): Promise<StrategyConfig | null> {
    const entity = await this.repository.findOne({ where: { pair } });
    return entity ? this.toConfig(entity) : null;
  }

  async save(config: StrategyConfig): Promise<void> {
    const entity = this.repository.create(config);
    await this.repository.save(entity);
  }

  async update(pair: string, patch: Partial<StrategyConfig>): Promise<void> {
    await this.repository.update({ pair }, patch);
  }

  async updateState(pair: string, state: StrategyState): Promise<void> {
    await this.repository.update({ pair }, { state });
  }

  async delete(pair: string): Promise<void> {
    await this.repository.delete({ pair });
  }

  private toConfig(entity: StrategyEntity): StrategyConfig {
    return {
      pair: entity.pair,
      enabled: entity.enabled,
      mode: entity.mode,
      params: entity.params,
      state: entity.state,
    };
  }
}
