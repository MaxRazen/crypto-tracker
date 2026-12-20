import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { RuleService } from '../../rule/rule.service';
import { Rule } from '../../rule/rule.types';
import { CreateRuleDto } from './dto/create-rule.dto';
import { UpdateRuleDto } from './dto/update-rule.dto';
import { RuleDto } from './dto/rule.dto';
import { ActivityService } from '../../activity/activity.service';

@Injectable()
export class ApiRulesService {
  private readonly logger = new Logger(ApiRulesService.name);

  constructor(
    private readonly ruleService: RuleService,
    private readonly activity: ActivityService,
  ) {}

  private async assertValid(rule: Rule): Promise<void> {
    const errors = await this.ruleService.validate(rule);
    if (errors.length) throw new BadRequestException(errors);
  }

  async create(createRuleDto: CreateRuleDto): Promise<Rule> {
    const rule: Rule = {
      uid: createRuleDto.uid,
      active: createRuleDto.active ?? false,
      pair: createRuleDto.pair,
      market: createRuleDto.market,
      fetchType: createRuleDto.fetchType ?? 'ws',
      activators: createRuleDto.activators,
      actions: createRuleDto.actions,
      activatedAt: null,
      deadlines: createRuleDto.deadlines || [],
      locked: createRuleDto.locked ?? false,
      note: createRuleDto.note,
    };

    await this.assertValid(rule);
    await this.ruleService.saveRule(rule);
    await this.activity.log('rule_edit', {
      actor: 'web',
      ref: rule.uid,
      data: { op: 'create', after: rule },
    });
    this.logger.log(`Rule ${rule.uid} created`);
    return rule;
  }

  async findAll(): Promise<RuleDto[]> {
    const rules = await this.ruleService.getAllRules();

    return rules.map((x) => {
      return {
        ...x,
        status: x.active ? 'active' : x.activatedAt ? 'activated' : 'inactive',
      } as RuleDto;
    });
  }

  async findOne(uid: string): Promise<Rule> {
    const rule = await this.ruleService.getRule(uid);
    if (!rule) {
      throw new NotFoundException(`Rule with uid ${uid} not found`);
    }
    return rule;
  }

  async findActive(): Promise<Rule[]> {
    return await this.ruleService.getActiveRules();
  }

  async update(uid: string, updateRuleDto: UpdateRuleDto): Promise<Rule> {
    const existingRule = await this.ruleService.getRule(uid);
    if (!existingRule) {
      throw new NotFoundException(`Rule with uid ${uid} not found`);
    }

    const patch = Object.fromEntries(
      Object.entries(updateRuleDto).filter(([, v]) => v !== undefined),
    );
    const updatedRule: Rule = { ...existingRule, ...patch };

    await this.assertValid(updatedRule);
    await this.ruleService.updateRule(uid, patch);
    await this.activity.log('rule_edit', {
      actor: 'web',
      ref: uid,
      data: { op: 'update', before: existingRule, after: updatedRule },
    });
    this.logger.log(`Rule ${uid} updated`);
    return updatedRule;
  }

  async remove(uid: string): Promise<void> {
    const rule = await this.ruleService.getRule(uid);
    if (!rule) {
      throw new NotFoundException(`Rule with uid ${uid} not found`);
    }

    await this.ruleService.deleteRule(uid);
    await this.activity.log('rule_edit', {
      actor: 'web',
      ref: uid,
      data: { op: 'delete', before: rule },
    });
    this.logger.log(`Rule ${uid} deleted`);
  }
}
