import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import orderConfig from './order.config';
import modeConfig from '../config/mode.config';
import agentConfig from './agent.config';
import { AgentPolicyService } from './agent-policy.service';
import { OrderService } from './order.service';
import { OrderRepository } from './order.repository';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrderEntity } from './entities/order.entity';
import { ExchangeModule } from '../exchange/exchange.module';
import { PositionEntity } from './entities/position.entity';
import { PositionRepository } from './position.repository';

@Module({
  imports: [
    ConfigModule.forFeature(orderConfig),
    ConfigModule.forFeature(modeConfig),
    ConfigModule.forFeature(agentConfig),
    TypeOrmModule.forFeature([OrderEntity, PositionEntity]),
    ExchangeModule,
  ],
  providers: [
    OrderRepository,
    PositionRepository,
    AgentPolicyService,
    OrderService,
  ],
  exports: [OrderService, PositionRepository, AgentPolicyService],
})
export class OrderModule {}
