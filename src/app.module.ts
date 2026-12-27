import { Module } from '@nestjs/common';
import { join } from 'path';
import { ServeStaticModule } from '@nestjs/serve-static';
import { ScheduleModule } from '@nestjs/schedule';
import { RuleModule } from './rule/rule.module';
import { OrderModule } from './order/order.module';
import { ConfigModule } from '@nestjs/config';
import { ExchangeModule } from './exchange/exchange.module';
import { AppController } from './app.controller';
import { ApiModule } from './api/api.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrderEntity } from './order/entities/order.entity';
import { RuleEntity } from './rule/entities/rule.entity';
import { PositionEntity } from './order/entities/position.entity';
import { StrategyEntity } from './strategy/entities/strategy.entity';
import { MaWatcherEntity } from './ma-watcher/entities/ma-watcher.entity';
import authConfig from './auth/auth.config';
import { ConfigService } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { DataProviderModule } from './data-provider/data-provider.module';
import { RuleEngineModule } from './rule-engine/rule-engine.module';
import { StrategyModule } from './strategy/strategy.module';
import { MaWatcherModule } from './ma-watcher/ma-watcher.module';
import { NotificationModule } from './notification/notification.module';
import { EventModule } from './event/event.module';
import storageConfig from './config/storage.config';
import { APP_PIPE } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ActivityModule } from './activity/activity.module';
import { ActivityEntity } from './activity/activity.entity';
import { AgentTokenEntity } from './auth/agent-token.entity';
import { AgentSettingsEntity } from './agent/entities/agent-settings.entity';
import { AgentNoteEntity } from './agent/entities/agent-note.entity';
import { AgentRunLogEntity } from './agent/entities/agent-run-log.entity';

@Module({
  imports: [
    ConfigModule.forRoot({
      load: [storageConfig],
    }),
    ConfigModule.forFeature(authConfig),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        type: 'sqlite',
        database:
          configService.get<string>('storage.DB_URL') || '.data/db.sqlite',
        entities: [
          OrderEntity,
          RuleEntity,
          PositionEntity,
          StrategyEntity,
          MaWatcherEntity,
          ActivityEntity,
          AgentTokenEntity,
          AgentSettingsEntity,
          AgentNoteEntity,
          AgentRunLogEntity,
        ],
        synchronize: true, // Set to false in production and use migrations
        logging: false,
      }),
      inject: [ConfigService],
    }),
    ScheduleModule.forRoot(),
    RuleModule,
    OrderModule,
    ExchangeModule,
    ApiModule,
    AuthModule,
    DataProviderModule,
    RuleEngineModule,
    StrategyModule,
    MaWatcherModule,
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', 'web', 'dist'),
      serveRoot: '/',
      exclude: ['/api/{*any}', '/auth/{*any}', '/mcp'],
    }),
    NotificationModule,
    EventModule,
    ActivityModule,
  ],
  controllers: [AppController],
  providers: [
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({ whitelist: true, transform: true }),
    },
  ],
})
export class AppModule {}
