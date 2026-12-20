import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtStrategy } from './jwt.strategy';
import { JwtAuthGuard } from './jwt-auth.guard';
import { AuthController } from './auth.controller';
import authConfig from './auth.config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentTokenEntity } from './agent-token.entity';
import { AgentAuthGuard } from './agent-auth.guard';

@Module({
  imports: [
    ConfigModule.forFeature(authConfig),
    TypeOrmModule.forFeature([AgentTokenEntity]),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => {
        const authCfg =
          configService.get<import('./auth.config').AuthConfig>('auth');
        return {
          secret: authCfg.jwtSecret,
          signOptions: {
            expiresIn: '1h',
          },
        };
      },
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [JwtStrategy, JwtAuthGuard, AgentAuthGuard],
  // TypeOrmModule: guards are instantiated in the module that uses them
  exports: [
    JwtAuthGuard,
    AgentAuthGuard,
    PassportModule,
    JwtModule,
    TypeOrmModule,
  ],
})
export class AuthModule {}
