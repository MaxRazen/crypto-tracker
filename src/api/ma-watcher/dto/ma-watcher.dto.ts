import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Min,
} from 'class-validator';

export class CreateMaWatcherDto {
  @ApiProperty({ description: 'Trading pair', example: 'BTC-USDT' })
  @IsString()
  @Matches(/^[A-Z0-9]+-[A-Z0-9]+$/, {
    message: 'pair must look like BASE-QUOTE, e.g. BTC-USDT',
  })
  pair: string;

  @ApiPropertyOptional({
    description: 'SMA periods [a, b, c], fastest first',
    example: [7, 25, 99],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(3)
  @ArrayMaxSize(3)
  @IsInt({ each: true })
  @Min(2, { each: true })
  periods?: [number, number, number];

  @ApiPropertyOptional({
    description: 'Timeframes to watch',
    example: ['5m', '15m', '1h'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  timeframes?: string[];

  @ApiPropertyOptional({
    description:
      'The single timeframe whose crossings activate rules (must be one of timeframes)',
    example: '15m',
  })
  @IsOptional()
  @IsString()
  actionTimeframe?: string;

  @ApiPropertyOptional({
    description: 'Rule activated on a×b cross-up (omit for signal-only)',
  })
  @IsOptional()
  @IsString()
  buyRuleUid?: string;

  @ApiPropertyOptional({
    description:
      'Rule activated on b×c cross-up while a>b (omit for signal-only)',
  })
  @IsOptional()
  @IsString()
  strongBuyRuleUid?: string;

  @ApiPropertyOptional({
    description:
      'Rule activated when b crosses back above a (omit for signal-only)',
  })
  @IsOptional()
  @IsString()
  sellRuleUid?: string;
}

export class UpdateMaWatcherDto {
  @ApiPropertyOptional({ description: 'Switch the watcher on/off' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ description: 'SMA periods [a, b, c]' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(3)
  @ArrayMaxSize(3)
  @IsInt({ each: true })
  @Min(2, { each: true })
  periods?: [number, number, number];

  @ApiPropertyOptional({ description: 'Timeframes to watch' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  timeframes?: string[];

  @ApiPropertyOptional({ description: 'Action timeframe' })
  @IsOptional()
  @IsString()
  actionTimeframe?: string;

  @ApiPropertyOptional({ description: 'Buy rule uid (null clears the link)' })
  @IsOptional()
  buyRuleUid?: string | null;

  @ApiPropertyOptional({
    description: 'Strong-buy rule uid (null clears the link)',
  })
  @IsOptional()
  strongBuyRuleUid?: string | null;

  @ApiPropertyOptional({ description: 'Sell rule uid (null clears the link)' })
  @IsOptional()
  sellRuleUid?: string | null;
}
