import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApiOrdersService } from './orders/api.orders.service';
import { ApiOrderController } from './orders/api.orders.controller';
import { ApiRulesService } from './rules/api.rules.service';
import { ApiRulesController } from './rules/api.rules.controller';
import { ExchangeModule } from '../exchange/exchange.module';
import { RuleModule } from '../rule/rule.module';
import { AuthModule } from '../auth/auth.module';
import { OrderRepository } from '../order/order.repository';
import { PositionRepository } from '../order/position.repository';
import { OrderEntity } from '../order/entities/order.entity';
import { PositionEntity } from '../order/entities/position.entity';
import { ApiAccountService } from './account/api.account.service';
import { ApiAccountController } from './account/api.account.controller';
import { ApiCandlesController } from './candles/api.candles.controller';
import { ApiWsGateway } from './ws/api.ws.gateway';
import { ApiStrategyController } from './strategy/api.strategy.controller';
import { StrategyModule } from '../strategy/strategy.module';
import { ApiMaWatcherController } from './ma-watcher/api.ma-watcher.controller';
import { MaWatcherModule } from '../ma-watcher/ma-watcher.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([OrderEntity, PositionEntity]),
    ExchangeModule,
    RuleModule,
    AuthModule,
    StrategyModule,
    MaWatcherModule,
  ],
  controllers: [
    ApiOrderController,
    ApiRulesController,
    ApiAccountController,
    ApiStrategyController,
    ApiMaWatcherController,
    ApiCandlesController,
  ],
  providers: [
    ApiOrdersService,
    ApiRulesService,
    ApiAccountService,
    OrderRepository,
    PositionRepository,
    ApiWsGateway,
  ],
})
export class ApiModule {}
