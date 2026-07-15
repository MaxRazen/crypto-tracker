import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import modeConfig from '../config/mode.config';
import { ExchangeModule } from '../exchange/exchange.module';
import { OrderModule } from '../order/order.module';
import { BinanceWsService } from '../data-provider/binance-ws.service';
import { MarketDataService } from '../data-provider/market-data.service';
import { StrategyEntity } from './entities/strategy.entity';
import { StrategyRepository } from './strategy.repository';
import { StrategyEngineService } from './strategy-engine.service';

@Module({
  imports: [
    ConfigModule.forFeature(modeConfig),
    TypeOrmModule.forFeature([StrategyEntity]),
    ExchangeModule,
    OrderModule,
  ],
  providers: [
    // Deliberately module-scoped instances (not imported from DataProviderModule):
    // the strategy engine owns a separate Binance WS connection and candle
    // buffers, so rule-engine hot reloads can't tear down strategy streams
    // and vice versa.
    BinanceWsService,
    MarketDataService,
    StrategyRepository,
    StrategyEngineService,
  ],
  exports: [StrategyEngineService],
})
export class StrategyModule {}
