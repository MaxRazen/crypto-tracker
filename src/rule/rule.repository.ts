import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RuleEntity } from './entities/rule.entity';
import { Rule } from './rule.types';

@Injectable()
export class RuleRepository {
  constructor(
    @InjectRepository(RuleEntity)
    private readonly repository: Repository<RuleEntity>,
  ) {}

  async findAll(): Promise<Rule[]> {
    const entities = await this.repository.find();
    return entities.map((entity) => this.entityToRule(entity));
  }

  async findActive(): Promise<Rule[]> {
    const entities = await this.repository.find({
      where: { active: true },
    });
    return entities.map((entity) => this.entityToRule(entity));
  }

  async findOne(uid: string): Promise<Rule | null> {
    const entity = await this.repository.findOne({ where: { uid } });
    return entity ? this.entityToRule(entity) : null;
  }

  async save(rule: Rule): Promise<void> {
    const entityData = this.ruleToEntity(rule);
    const entity = this.repository.create(entityData);
    await this.repository.save(entity);
  }

  async update(uid: string, rule: Partial<Rule>): Promise<void> {
    await this.repository.update({ uid }, this.ruleToEntity(rule));
  }

  async delete(uid: string): Promise<void> {
    await this.repository.delete({ uid });
  }

  /** Maps only the fields that are set, so a partial update leaves the rest alone */
  private ruleToEntity(rule: Partial<Rule>): Partial<RuleEntity> {
    const entity: Partial<RuleEntity> = {};
    for (const key of [
      'uid',
      'active',
      'pair',
      'market',
      'fetchType',
      'activators',
      'actions',
      'activatedAt',
      'source',
      'locked',
      'note',
    ] as const) {
      if (rule[key] !== undefined) (entity as any)[key] = rule[key];
    }
    if (rule.deadlines !== undefined) {
      entity.deadlines = JSON.stringify(rule.deadlines);
    }
    return entity;
  }

  private entityToRule(entity: RuleEntity): Rule {
    return {
      uid: entity.uid,
      active: entity.active,
      pair: entity.pair,
      market: entity.market,
      fetchType: entity.fetchType,
      activators: entity.activators,
      actions: entity.actions,
      activatedAt: entity.activatedAt,
      deadlines:
        typeof entity.deadlines === 'string'
          ? JSON.parse(entity.deadlines)
          : [],
      source: entity.source,
      locked: entity.locked,
      note: entity.note,
      updatedAt: entity.updatedAt,
    };
  }
}
