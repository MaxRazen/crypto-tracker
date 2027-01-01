import { Injectable, Logger } from '@nestjs/common';
import { ExchangeService } from '../../exchange/exchange.service';
import { Order as ExchangeOrder } from 'ccxt';
import { ListExchangeOrdersDto } from './dto/list-exchange-orders.dto';
import { OrderRepository } from '../../order/order.repository';
import { PositionRepository } from '../../order/position.repository';
import { ListInternalOrdersDto } from './dto/list-local-orders.dto';
import {
  ListInternalOrdersResponseDto,
  InternalOrderDto,
  InternalPositionDto,
} from './dto/list-local-orders.response.dto';
import { OrderPerformanceDto } from './dto/order-performance.dto';

export { OrderPerformanceDto };

/** Binance order history has no fees, so assume the standard spot rate on every fill */
const FEE_RATE = 0.001;

/**
 * Profit after fees on the volume both bought and sold. Anything sold beyond
 * what was bought in the range has no known cost, so it is not counted.
 */
function matchedProfit(
  buyVolume: number,
  buyCost: number,
  sellVolume: number,
  sellCost: number,
): { profit: number; costBasis: number } {
  const volume = Math.min(buyVolume, sellVolume);
  if (volume <= 0) return { profit: 0, costBasis: 0 };
  const costBasis = (buyCost / buyVolume) * volume * (1 + FEE_RATE);
  const proceeds = (sellCost / sellVolume) * volume * (1 - FEE_RATE);
  return { profit: proceeds - costBasis, costBasis };
}

@Injectable()
export class ApiOrdersService {
  private readonly logger = new Logger(ApiOrdersService.name);

  constructor(
    private readonly exchangeService: ExchangeService,
    private readonly orderRepository: OrderRepository,
    private readonly positionRepository: PositionRepository,
  ) {}

  /**
   * Sanitize symbol format (CCXT uses standard format like BTC/USDT)
   */
  private sanitizeSymbol(pair: string): string {
    // Convert formats like BTCUSDT or BTC-USDT to BTC/USDT
    const upper = pair.toUpperCase().replace(/[-_]/g, '');
    // Try to detect base/quote (simplified - assumes common quote currencies)
    const quoteCurrencies = ['USDT', 'USDC', 'BTC', 'ETH', 'BNB', 'BUSD'];
    for (const quote of quoteCurrencies) {
      if (upper.endsWith(quote)) {
        const base = upper.slice(0, -quote.length);
        if (base.length > 0) {
          return `${base}/${quote}`;
        }
      }
    }
    // If no match, return as-is (CCXT might handle it)
    return upper.includes('/') ? upper : pair.toUpperCase();
  }

  async listExchangeOrders({
    pair,
    exchange,
    computePerformance,
    ...dto
  }: ListExchangeOrdersDto): Promise<{
    orders: ExchangeOrder[];
    performance?: OrderPerformanceDto;
  }> {
    const exchangeId = exchange || 'binance';

    // Convert date strings to timestamps
    const since = dto.since ? new Date(dto.since).getTime() : undefined;
    const until = dto.until ? new Date(dto.until).getTime() : undefined;

    // Sanitize symbol if provided
    const symbol = pair ? this.sanitizeSymbol(pair) : undefined;

    // Fetch orders from the exchange
    let orders: ExchangeOrder[] = [];
    try {
      orders = await this.exchangeService.getOrders(exchangeId, symbol, since);
    } catch (error) {
      this.logger.error(
        `Failed to fetch orders from ${exchangeId}: ${error.message}`,
        error.stack,
      );
      throw error;
    }

    // Filter by until date if provided
    if (until) {
      orders = orders.filter((order) => {
        const orderTime = order.timestamp || order.datetime;
        if (!orderTime) return true;
        const orderTimestamp =
          typeof orderTime === 'number'
            ? orderTime
            : new Date(orderTime).getTime();
        return orderTimestamp <= until;
      });
    }

    // Filter by status if provided (client-side; not all exchanges support it server-side)
    if (dto.status?.length) {
      orders = orders.filter((order) => dto.status!.includes(order.status));
    }

    return {
      orders,
      performance: computePerformance
        ? this.computePerformance(orders)
        : undefined,
    };
  }

  private computePerformance(orders: ExchangeOrder[]): OrderPerformanceDto {
    let totalBuyVolume = 0;
    let totalBuyCost = 0;
    let totalSellVolume = 0;
    let totalSellCost = 0;

    let anticipatedBuyVolume = 0;
    let anticipatedBuyCost = 0;
    let anticipatedSellVolume = 0;
    let anticipatedSellCost = 0;

    let activeOrders = 0;
    let cancelledOrders = 0;

    for (const order of orders) {
      // Active Orders
      const isActive = ['open', 'new'].includes(order.status);
      if (isActive) {
        activeOrders++;
      }

      // Cancelled Orders (may still be partially filled)
      if (['expired', 'canceled'].includes(order.status)) {
        cancelledOrders++;
      }

      const filled = order.filled || 0;
      const price = order.price || 0;
      const cost = order.cost || filled * price;

      // Only an open order with a limit price can still fill at a known price
      const remaining =
        isActive && price ? (order.remaining ?? order.amount - filled) : 0;
      const anticipatedVal = remaining * price;

      if (order.side === 'buy') {
        totalBuyVolume += filled;
        totalBuyCost += cost;
        anticipatedBuyVolume += remaining;
        anticipatedBuyCost += anticipatedVal;
      } else if (order.side === 'sell') {
        totalSellVolume += filled;
        totalSellCost += cost;
        anticipatedSellVolume += remaining;
        anticipatedSellCost += anticipatedVal;
      }
    }

    const avgBuyPrice = totalBuyVolume > 0 ? totalBuyCost / totalBuyVolume : 0;
    const avgSellPrice =
      totalSellVolume > 0 ? totalSellCost / totalSellVolume : 0;

    const fees = (totalBuyCost + totalSellCost) * FEE_RATE;

    const { profit, costBasis } = matchedProfit(
      totalBuyVolume,
      totalBuyCost,
      totalSellVolume,
      totalSellCost,
    );

    // Profit Percent (ROI on sold items)
    const profitPercent = costBasis > 0 ? (profit / costBasis) * 100 : 0;

    // Anticipated Profit
    // We assume all open orders are executed at their limit price
    const { profit: anticipatedProfit } = matchedProfit(
      totalBuyVolume + anticipatedBuyVolume,
      totalBuyCost + anticipatedBuyCost,
      totalSellVolume + anticipatedSellVolume,
      totalSellCost + anticipatedSellCost,
    );

    const volume = totalBuyVolume + totalSellVolume;

    return {
      profitPercent: Number(profitPercent.toFixed(2)),
      profit: Number(profit.toFixed(2)),
      anticipatedProfit: Number(anticipatedProfit.toFixed(2)),
      fees: Number(fees.toFixed(8)),
      totalOrders: orders.length - cancelledOrders,
      cancelledOrders,
      activeOrders,
      avgBuyPrice: Number(avgBuyPrice.toFixed(8)),
      avgSellPrice: Number(avgSellPrice.toFixed(8)),
      volume: Number(volume.toFixed(8)),
    };
  }

  async listInternalOrders(
    dto: ListInternalOrdersDto,
  ): Promise<ListInternalOrdersResponseDto> {
    const [orders, positions] = await Promise.all([
      this.orderRepository.findByFilters({
        since: dto.since,
        until: dto.until,
        pair: dto.pair,
        ruleId: dto.ruleId,
        status: dto.status as any,
      }),
      this.positionRepository.findOpenPositions(),
    ]);

    return {
      orders: orders.map(
        (o): InternalOrderDto => ({
          uid: o.uid,
          pair: o.pair,
          side: o.side,
          type: o.type,
          price: o.price,
          quantity: o.quantity,
          status: o.status ?? 'new',
          externalUid: o.externalUid,
          actionId: o.actionId,
          filledQuantity: o.filledQuantity,
          placedAt: o.placedAt,
          submittedAt: o.submittedAt,
          completedAt: o.completedAt,
          errorMessage: o.errorMessage,
          source: o.source,
          notional: o.notional,
        }),
      ),
      positions: positions.map(
        (p): InternalPositionDto => ({
          pair: p.pair,
          side: p.side,
          quantity: p.quantity,
          averagePrice: p.averagePrice,
          orderUid: p.orderUid,
          actionId: p.actionId,
          openedAt: p.openedAt,
          closedAt: p.closedAt,
          isOpen: p.isOpen,
        }),
      ),
    };
  }
}
