import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsNumberString,
  IsOptional,
  Matches,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class PlaceOrderQuantityDto {
  @ApiProperty({ enum: ['fixed', 'percent'], example: 'fixed' })
  @IsIn(['fixed', 'percent'])
  type: 'fixed' | 'percent';

  @ApiProperty({
    description:
      'fixed: amount of the base asset. percent: share of the free balance (quote for buy, base for sell).',
    example: '0.5',
  })
  @IsNumberString()
  value: string;
}

/** Validated the same way for REST and for the MCP order tools. */
export class PlaceOrderDto {
  @ApiProperty({
    description:
      'Idempotency key: placing again with the same id returns the first order',
    example: 'sol-dip-2026-12-20',
  })
  @Matches(/^[\w.-]{1,64}$/, {
    message: 'clientOrderId must be 1-64 letters, digits, ".", "-" or "_"',
  })
  clientOrderId: string;

  @ApiProperty({ example: 'SOL-USDT' })
  @Matches(/^[A-Z0-9]+-[A-Z0-9]+$/, {
    message: 'pair must look like BASE-QUOTE, e.g. BTC-USDT',
  })
  pair: string;

  @ApiProperty({ enum: ['buy', 'sell'] })
  @IsIn(['buy', 'sell'])
  side: 'buy' | 'sell';

  @ApiProperty({ enum: ['market', 'limit'] })
  @IsIn(['market', 'limit'])
  type: 'market' | 'limit';

  @ApiPropertyOptional({
    description: 'Required for limit orders; ignored for market orders',
    example: '150.5',
  })
  @ValidateIf((o) => o.type === 'limit')
  @IsNumberString()
  price?: string;

  @ApiProperty({ type: PlaceOrderQuantityDto })
  @ValidateNested()
  @Type(() => PlaceOrderQuantityDto)
  quantity: PlaceOrderQuantityDto;

  @ApiPropertyOptional({ description: 'Why (kept in the activity log)' })
  @IsOptional()
  reason?: string;
}
