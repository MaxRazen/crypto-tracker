import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { OHLCV } from 'ccxt';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { pairToCcxtSymbol } from '../../data-provider/data-provider.types';
import { ExchangeService } from '../../exchange/exchange.service';
import { MA_SUPPORTED_TIMEFRAMES } from '../../ma-watcher/ma-watcher.types';

// Binance's maximum per request
const CANDLE_LIMIT = 1000;

@ApiTags('candles')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('api/candles')
export class ApiCandlesController {
  constructor(private readonly exchangeService: ExchangeService) {}

  @Get(':pair')
  @ApiOperation({ summary: `Up to ${CANDLE_LIMIT} candles for a pair` })
  @ApiParam({ name: 'pair', example: 'BTC-USDT' })
  @ApiQuery({ name: 'timeframe', enum: MA_SUPPORTED_TIMEFRAMES })
  @ApiQuery({
    name: 'before',
    required: false,
    description: 'Only candles opened before this time (ms); default: latest',
  })
  @ApiResponse({
    status: 200,
    description:
      'Oldest first: [timestamp (ms), open, high, low, close, volume]',
  })
  async findAll(
    @Param('pair') pair: string,
    @Query('timeframe') timeframe: string,
    @Query('before') before?: string,
  ): Promise<OHLCV[]> {
    if (!MA_SUPPORTED_TIMEFRAMES.includes(timeframe)) {
      throw new BadRequestException(
        `timeframe must be one of ${MA_SUPPORTED_TIMEFRAMES.join(', ')}`,
      );
    }
    if (before !== undefined && !/^\d{1,13}$/.test(before)) {
      throw new BadRequestException('before must be a timestamp in ms');
    }
    return this.exchangeService.market.fetchOHLCV(
      pairToCcxtSymbol(pair),
      timeframe,
      undefined,
      CANDLE_LIMIT,
      before ? { until: Number(before) - 1 } : {},
    );
  }
}
