import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import modeConfig from '../config/mode.config';
import { ExchangeModule } from '../exchange/exchange.module';
import { RuleModule } from '../rule/rule.module';
import { BinanceWsService } from '../data-provider/binance-ws.service';
import { MarketDataService } from '../data-provider/market-data.service';
import { MaWatcherEntity } from './entities/ma-watcher.entity';
import { MaWatcherRepository } from './ma-watcher.repository';
import { MaWatcherEngineService } from './ma-watcher-engine.service';

@Module({
  imports: [
    ConfigModule.forFeature(modeConfig),
    TypeOrmModule.forFeature([MaWatcherEntity]),
    ExchangeModule,
    RuleModule,
  ],
  providers: [
    // Module-scoped WS/market-data instances — same isolation pattern as
    // StrategyModule: each engine owns its own stream lifecycle.
    BinanceWsService,
    MarketDataService,
    MaWatcherRepository,
    MaWatcherEngineService,
  ],
  exports: [MaWatcherEngineService],
})
export class MaWatcherModule {}
