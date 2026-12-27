import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { ManualOrder, Order, OrderSource, Quantity } from './order.types';
import { Cron, CronExpression } from '@nestjs/schedule';
import orderConfig from './order.config';
import modeConfig, { ModeConfig } from '../config/mode.config';
import { ConfigType } from '@nestjs/config';
import { OrderRepository } from './order.repository';
import { ExchangeService } from '../exchange/exchange.service';
import { PositionRepository } from './position.repository';
import { Order as CCXTOrder, OperationFailed, OrderNotFound } from 'ccxt';
import { createHash } from 'crypto';
import { Subscription } from 'rxjs';
import { EventService } from '../event/event.service';
import { OrderActionEvent } from '../event/event.types';
import { AgentPolicyService } from './agent-policy.service';

// Longer than a request can stay in flight, so "not found" after it is final
const LOOKUP_DELAY_MS = 60_000;

/** Our id for the order on the exchange. Hashed because Binance allows 36 characters and uids can be longer. */
export const exchangeClientId = (uid: string): string =>
  createHash('sha256').update(uid).digest('hex').slice(0, 32);

export type ResolvedOrder = {
  price: number;
  quantity: number;
  notional: number;
  /** Why the order must not be sent; absent when it is within every limit */
  denied?: string;
};

@Injectable()
export class OrderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrderService.name);
  private readonly DEFAULT_EXCHANGE_ID = 'binance';
  private eventSub: Subscription | null = null;

  private orders: Order[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private orderRepository: OrderRepository,
    private exchangeService: ExchangeService,
    private positionRepository: PositionRepository,
    private eventService: EventService,
    private agentPolicy: AgentPolicyService,

    @Inject(orderConfig.KEY)
    private config: ConfigType<typeof orderConfig>,
    @Inject(modeConfig.KEY)
    private modeConfig: ModeConfig,
  ) {}

  async onModuleInit() {
    this.orders = await this.orderRepository.findActive();
    this.logger.log(
      `Order service initialized with ${this.orders.length} active orders`,
    );

    this.eventSub = this.eventService.onOrderAction$.subscribe({
      next: (event) => {
        this.placeOrder(this.toOrder(event)).catch((err) =>
          this.logger.error(
            `Failed to place order for rule ${event.rule.uid}: ${err.message}`,
          ),
        );
      },
      error: (err) =>
        this.logger.error(`Order action event stream error: ${err.message}`),
    });
  }

  onModuleDestroy() {
    this.eventSub?.unsubscribe();
  }

  private toOrder(event: OrderActionEvent): Order {
    return {
      uid: `${event.rule.uid}-${event.action.type}-${event.timestamp}`,
      pair: event.rule.pair,
      price: event.action.context.price || String(event.price),
      side: event.action.type,
      type: event.action.context.type,
      quantity: event.action.context.quantity,
      actionId: `${event.rule.uid}-${event.action.type}`,
      // Rules the agent wrote or touched stay under the agent limits
      source: event.rule.source === 'agent' ? 'agent' : 'rule',
    };
  }

  async placeOrder(dto: Order): Promise<Order | undefined> {
    if (!this.modeConfig.isLiveMode) {
      this.logger.log(
        `Order not placed (${this.modeConfig.isIdleMode ? 'idle' : 'plane'} mode): ${dto.side} ${dto.pair} @ ${dto.price}`,
      );
      return;
    }

    if (dto.actionId) {
      const existingOrder = await this.orderRepository.findActiveByActionId(
        dto.actionId,
      );
      if (existingOrder) {
        this.logger.warn(
          `Order with actionId ${dto.actionId} already exists, skipping duplicate`,
        );
        return;
      }
    }

    if (this.orders.some((o) => o.uid === dto.uid)) {
      this.logger.warn(`Order UID:${dto.uid} has been already placed`);
      return;
    }

    const order: Order = {
      ...dto,
      source: dto.source ?? 'rule',
      status: 'new',
      placedAt: Date.now(),
    };

    this.orders.push(order);
    await this.orderRepository.create(order);
    this.logger.log(
      `Order UID:${dto.uid} placed${dto.actionId ? ` with actionId: ${dto.actionId}` : ''}`,
    );

    // Submit immediately; cron acts as recovery for orders persisted but not yet submitted
    await this.submitOrder(order);
    return order;
  }

  private manualToOrder(dto: ManualOrder, source: OrderSource): Order {
    return {
      uid: `${source}-${dto.clientOrderId}`,
      pair: dto.pair,
      side: dto.side,
      type: dto.type,
      price: dto.price ?? '',
      quantity: dto.quantity,
      source,
    };
  }

  /** Quantity, notional and the limit verdict, without placing anything. */
  previewOrder(dto: ManualOrder, source: OrderSource): Promise<ResolvedOrder> {
    return this.resolveOrder(this.manualToOrder(dto, source));
  }

  /**
   * Places an order that does not come from a rule. Idempotent per
   * clientOrderId. Outside live mode nothing is placed: the result is the
   * preview, flagged as a dry run.
   */
  async placeManualOrder(dto: ManualOrder, source: OrderSource) {
    const order = this.manualToOrder(dto, source);
    const existing = await this.orderRepository.findByUid(order.uid);
    if (existing) return existing;

    if (!this.modeConfig.isLiveMode) {
      return {
        dryRun: true,
        mode: this.modeConfig.isIdleMode ? 'idle' : 'plane',
        ...(await this.resolveOrder(order)),
      };
    }
    return (
      (await this.placeOrder(order)) ??
      (await this.orderRepository.findByUid(order.uid))
    );
  }

  async cancelOrder(uid: string): Promise<Order> {
    return this.serial(async () => {
      const order = this.orders.find((o) => o.uid === uid);
      if (!order) throw new NotFoundException(`No open order with uid ${uid}`);

      if (order.status === 'pending') {
        const cancelled = await this.exchangeService.cancelOrder(
          this.DEFAULT_EXCHANGE_ID,
          order.externalUid,
          this.normalizeSymbol(order.pair),
          this.lookupParams(order),
        );
        if (cancelled?.filled > 0) {
          // A partial fill before the cancel still changes the position
          order.filledQuantity = cancelled.filled;
          await this.handleOrderCompletion(order, cancelled);
        }
      }

      order.status = 'cancelled';
      order.completedAt = Date.now();
      await this.save(order);
      this.orders = this.orders.filter((o) => o.uid !== uid);
      this.logger.log(`Order UID:${uid} cancelled`);
      return order;
    });
  }

  /** Without the exchange's id (its reply was lost) the order is addressed by ours */
  private lookupParams(order: Order) {
    return order.externalUid
      ? {}
      : { clientOrderId: exchangeClientId(order.uid) };
  }

  /** Submits and cancels run one at a time, so each limit check sees the order before it */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async save(order: Order): Promise<void> {
    await this.orderRepository.update(order);
    this.eventService.emitOrderStatus(order);
  }

  @Cron(CronExpression.EVERY_MINUTE, {
    name: 'order-service',
    waitForCompletion: true,
  })
  async orderProcessor() {
    // Snapshot to avoid mutation issues when removing terminal orders mid-loop
    const snapshot = [...this.orders];

    this.logger.debug(
      `Process orders\n\t${snapshot.map((x) => x.pair).join('\n\t')}`,
    );

    for (const order of snapshot) {
      if (order.status === 'new') {
        // Recovery path: submit orders that survived a crash before submitOrder ran
        await this.submitOrder(order);
      } else if (order.status === 'pending') {
        await this.trackOrder(order);
      }

      if (
        order.status === 'completed' ||
        order.status === 'cancelled' ||
        order.status === 'failed'
      ) {
        this.orders = this.orders.filter((o) => o.uid !== order.uid);
      }
    }
  }

  private submitOrder(order: Order) {
    return this.serial(() => this.doSubmit(order));
  }

  private async doSubmit(order: Order) {
    // Queued twice (placeOrder and the cron recovery) or cancelled meanwhile
    if (order.status !== 'new') return;

    try {
      this.logger.log(`Submitting order UID:${order.uid}`);

      const { quantity, notional, denied } = await this.resolveOrder(order);

      if (denied) {
        order.status = 'failed';
        order.errorMessage = denied;
        await this.save(order);
        this.logger.error(`Order UID:${order.uid} failed: ${denied}`);
        return;
      }
      order.notional = notional;

      const symbol = this.normalizeSymbol(order.pair);
      const side = order.side;
      const params = { clientOrderId: exchangeClientId(order.uid) };

      // Saved before sending: if the reply is lost or the app dies, trackOrder
      // looks the order up by its client id instead of it being sent again
      order.status = 'pending';
      order.submittedAt = Date.now();
      await this.orderRepository.update(order);

      let submittedOrder: CCXTOrder;

      if (order.type === 'market') {
        submittedOrder = await this.exchangeService.createMarketOrder(
          this.DEFAULT_EXCHANGE_ID,
          symbol,
          side,
          quantity,
          params,
        );
      } else {
        const price = parseFloat(order.price);
        submittedOrder = await this.exchangeService.createLimitOrder(
          this.DEFAULT_EXCHANGE_ID,
          symbol,
          side,
          quantity,
          price,
          params,
        );
      }

      this.logger.debug(
        `Submitted order uid=${order.uid} pair=${order.pair} status=${submittedOrder.status}`,
      );

      order.externalUid = submittedOrder.id?.toString();

      await this.save(order);
      this.logger.log(`Order UID:${order.uid} submitted to exchange`);
    } catch (error) {
      if (order.externalUid || error instanceof OperationFailed) {
        // The exchange has, or may have, the order: it stays pending
        order.errorMessage = `Not confirmed by the exchange yet, checking: ${error.message}`;
      } else {
        order.status = 'failed';
        order.errorMessage = error.message;
      }
      await this.save(order);
      this.logger.error(
        `Failed to submit order UID:${order.uid}: ${error.message}`,
        error.stack,
      );
    }
  }

  private async trackOrder(order: Order) {
    if (
      !order.externalUid &&
      Date.now() - (order.submittedAt ?? 0) < LOOKUP_DELAY_MS
    ) {
      return;
    }

    try {
      const symbol = this.normalizeSymbol(order.pair);
      const submittedOrder = await this.exchangeService.getOrder(
        this.DEFAULT_EXCHANGE_ID,
        order.externalUid,
        symbol,
        this.lookupParams(order),
      );

      if (!order.externalUid) {
        order.externalUid = submittedOrder.id?.toString();
        order.errorMessage = null;
        await this.save(order);
        this.logger.log(`Order UID:${order.uid} found on exchange`);
      }

      this.logger.debug(
        `Track order uid=${order.uid} pair=${order.pair} status=${submittedOrder.status}`,
      );

      const isClosed =
        submittedOrder.status === 'closed' ||
        submittedOrder.status === 'filled';
      const isCancelled = ['canceled', 'rejected', 'expired'].includes(
        submittedOrder.status,
      );

      if (isClosed) {
        order.status = 'completed';
        order.completedAt = Date.now();
        order.filledQuantity = submittedOrder.filled;
        await this.handleOrderCompletion(order, submittedOrder);
        await this.save(order);
        this.logger.log(`Order UID:${order.uid} completed`);
      } else if (isCancelled) {
        order.status = 'cancelled';
        order.completedAt = Date.now();
        await this.save(order);
        this.logger.log(
          `Order UID:${order.uid} cancelled/rejected on exchange`,
        );
      } else if (
        submittedOrder.filled > 0 &&
        submittedOrder.filled !== (order.filledQuantity ?? 0)
      ) {
        // Partial fill: track progress but keep pending
        order.filledQuantity = submittedOrder.filled;
        await this.save(order);
        this.logger.log(
          `Order UID:${order.uid} partially filled: ${submittedOrder.filled}`,
        );
      }
    } catch (error) {
      if (!order.externalUid && error instanceof OrderNotFound) {
        order.status = 'failed';
        order.errorMessage = 'The order never reached the exchange';
        await this.save(order);
      }
      this.logger.error(
        `Failed to track order UID:${order.uid}: ${error.message}`,
        error.stack,
      );
    }
  }

  private async handleOrderCompletion(
    order: Order,
    ccxtOrder: CCXTOrder,
  ): Promise<void> {
    try {
      if (order.side === 'buy') {
        const existingPosition = await this.positionRepository.findOpenPosition(
          order.pair,
        );

        const filledAmount = ccxtOrder.filled || 0;
        const averagePrice = ccxtOrder.average || parseFloat(order.price);

        if (existingPosition) {
          const totalQuantity = existingPosition.quantity + filledAmount;
          const totalValue =
            existingPosition.quantity * existingPosition.averagePrice +
            filledAmount * averagePrice;
          const newAveragePrice = totalValue / totalQuantity;

          await this.positionRepository.updatePosition(order.pair, {
            quantity: totalQuantity,
            averagePrice: newAveragePrice,
          });
        } else {
          await this.positionRepository.create({
            pair: order.pair,
            side: 'buy',
            quantity: filledAmount,
            averagePrice: averagePrice,
            orderUid: order.uid,
            actionId: order.actionId,
            openedAt: order.submittedAt || Date.now(),
            isOpen: true,
          });
        }
      } else if (order.side === 'sell') {
        const openPosition = await this.positionRepository.findOpenPosition(
          order.pair,
        );

        if (openPosition && openPosition.side === 'buy') {
          const filledAmount = ccxtOrder.filled || 0;
          if (filledAmount <= 0) return;

          if (filledAmount >= openPosition.quantity) {
            await this.positionRepository.closePosition(order.pair, Date.now());
          } else {
            await this.positionRepository.updatePosition(order.pair, {
              quantity: openPosition.quantity - filledAmount,
            });
          }
        }
      }
    } catch (error) {
      this.logger.error(
        `Failed to handle position for order UID:${order.uid}: ${error.message}`,
        error.stack,
      );
    }
  }

  /**
   * Resolves price, quantity and notional and applies every cap. The single
   * gate in front of the exchange: submit, preview and dry run all use it.
   */
  private async resolveOrder(order: Order): Promise<ResolvedOrder> {
    const isAgent = order.source === 'agent';
    let lastPrice: number | undefined;

    // Agent orders are priced off the exchange, never off what the agent sent
    if (isAgent || !(parseFloat(order.price) > 0)) {
      const ticker = await this.exchangeService.getTicker(
        this.DEFAULT_EXCHANGE_ID,
        this.normalizeSymbol(order.pair),
      );
      lastPrice = ticker.last;
      if (order.type === 'market') order.price = String(lastPrice);
    }

    const price = parseFloat(order.price);
    const quantity = await this.calculateQuantity(order);
    const notional = quantity * price;

    let denied: string | undefined;
    if (!(quantity > 0)) {
      denied = 'Insufficient balance';
    } else if (isAgent) {
      denied =
        (await this.agentPolicy.checkOrder(order, notional, lastPrice)) ??
        undefined;
    }
    // Percent buys are capped through the balance; fixed ones need the check.
    // Strategy orders are sized by the strategy's own maxPositionQuote.
    if (
      !denied &&
      order.side === 'buy' &&
      order.quantity.type === 'fixed' &&
      order.source !== 'strategy' &&
      !(notional <= this.config.stake)
    ) {
      denied = `Order notional ${notional.toFixed(2)} exceeds ORDER_STAKE ${this.config.stake}`;
    }

    return { price, quantity, notional, denied };
  }

  private async calculateQuantity(order: Order): Promise<number> {
    const symbol = this.normalizeSymbol(order.pair);
    const [baseAsset, quoteAsset] = this.extractAssetsFromPair(order.pair);

    const balances = await this.exchangeService.getBalance(
      this.DEFAULT_EXCHANGE_ID,
    );

    const balanceInfo =
      order.side === 'buy' ? balances[quoteAsset] : balances[baseAsset];
    const balance = balanceInfo?.free || 0;

    if (balance <= 0) {
      return 0;
    }

    const availableBalance =
      order.side === 'buy' ? Math.min(balance, this.config.stake) : balance;

    const desiredQuantity = this.calculateDesiredQuantity(
      order.quantity,
      availableBalance,
      parseFloat(order.price),
      order.side,
    );

    try {
      const exchange = this.exchangeService.getExchange(
        this.DEFAULT_EXCHANGE_ID,
      );
      await exchange.loadMarkets();
      const market = exchange.markets[symbol];

      if (market) {
        const minQty = market.limits?.amount?.min || 0;
        const maxQty = market.limits?.amount?.max || Infinity;

        if (desiredQuantity < minQty || desiredQuantity > maxQty) {
          return 0;
        }

        return parseFloat(exchange.amountToPrecision(symbol, desiredQuantity));
      }
    } catch (error) {
      this.logger.warn(
        `Could not fetch market info for ${symbol}, using desired quantity: ${error.message}`,
      );
    }

    return desiredQuantity;
  }

  // Not private: pure function, tested directly
  calculateDesiredQuantity(
    quantity: Quantity,
    balance: number,
    price: number,
    side: 'buy' | 'sell',
  ): number {
    if (quantity.type !== 'percent') {
      return parseFloat(quantity.value);
    }
    const pct = parseFloat(quantity.value) / 100;
    if (side === 'buy') {
      // balance is quote currency; convert to base units via price
      return (balance / price) * pct;
    }
    // balance is base currency; sell a fraction directly
    return balance * pct;
  }

  private extractAssetsFromPair(pair: string): string[] {
    return pair.split('-');
  }

  // Not private: pure function, tested directly
  normalizeSymbol(pair: string): string {
    return pair.replace(/-/g, '/');
  }
}
