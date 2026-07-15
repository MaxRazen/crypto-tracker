import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';
import {
  StrategyMode,
  StrategyParams,
} from '../../../strategy/strategy.types';

export class CreateStrategyDto {
  @ApiProperty({
    description: 'Trading pair the strategy runs on',
    example: 'BTC-USDT',
  })
  @IsString()
  @Matches(/^[A-Z0-9]+-[A-Z0-9]+$/, {
    message: 'pair must look like BASE-QUOTE, e.g. BTC-USDT',
  })
  pair: string;

  @ApiPropertyOptional({
    description:
      "Execution mode: 'signal' evaluates and notifies only (virtual position), 'auto' also places market orders",
    enum: ['signal', 'auto'],
    default: 'signal',
  })
  @IsOptional()
  @IsIn(['signal', 'auto'])
  mode?: StrategyMode;

  @ApiPropertyOptional({
    description: 'Partial strategy parameter overrides (merged with defaults)',
    type: 'object',
    additionalProperties: true,
    example: { riskPerTradePct: 0.5, maxPositionQuote: 500 },
  })
  @IsOptional()
  @IsObject()
  params?: Partial<StrategyParams>;
}

export class UpdateStrategyDto {
  @ApiPropertyOptional({ description: 'Switch the strategy on/off' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    description: 'Execution mode',
    enum: ['signal', 'auto'],
  })
  @IsOptional()
  @IsIn(['signal', 'auto'])
  mode?: StrategyMode;

  @ApiPropertyOptional({
    description: 'Partial strategy parameter overrides (merged with current)',
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  params?: Partial<StrategyParams>;
}
