import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Subject, Observable } from 'rxjs';
import {
  RuleTriggeredEvent,
  OrderActionEvent,
  RuleActivationEvent,
  NotificationActionEvent,
  MarketUpdateEvent,
  StrategyUpdateEvent,
  StrategySignalEvent,
  MaWatcherUpdateEvent,
  MaCrossSignalEvent,
} from './event.types';
import { Order } from '../order/order.types';

/**
 * Central event bus.
 *
 * RuleEngineService emits events here; downstream services (OrderService,
 * NotificationService, …) subscribe to the public observables.
 * This keeps the rule-engine decoupled from every consumer.
 */
@Injectable()
export class EventService implements OnModuleDestroy {
  private readonly ruleTriggered$ = new Subject<RuleTriggeredEvent>();
  private readonly orderAction$ = new Subject<OrderActionEvent>();
  private readonly ruleActivation$ = new Subject<RuleActivationEvent>();
  private readonly notificationAction$ = new Subject<NotificationActionEvent>();
  private readonly marketUpdate$ = new Subject<MarketUpdateEvent>();
  private readonly strategyUpdate$ = new Subject<StrategyUpdateEvent>();
  private readonly strategySignal$ = new Subject<StrategySignalEvent>();
  private readonly maWatcherUpdate$ = new Subject<MaWatcherUpdateEvent>();
  private readonly maCrossSignal$ = new Subject<MaCrossSignalEvent>();
  private readonly orderStatus$ = new Subject<Order>();

  onModuleDestroy() {
    this.ruleTriggered$.complete();
    this.orderAction$.complete();
    this.ruleActivation$.complete();
    this.notificationAction$.complete();
    this.marketUpdate$.complete();
    this.strategyUpdate$.complete();
    this.strategySignal$.complete();
    this.maWatcherUpdate$.complete();
    this.maCrossSignal$.complete();
    this.orderStatus$.complete();
  }

  // ─── emit (called by producers) ─────────────────────────

  emitRuleTriggered(event: RuleTriggeredEvent): void {
    this.ruleTriggered$.next(event);
  }

  emitOrderAction(event: OrderActionEvent): void {
    this.orderAction$.next(event);
  }

  emitRuleActivation(event: RuleActivationEvent): void {
    this.ruleActivation$.next(event);
  }

  emitNotificationAction(event: NotificationActionEvent): void {
    this.notificationAction$.next(event);
  }

  emitMarketUpdate(event: MarketUpdateEvent): void {
    this.marketUpdate$.next(event);
  }

  emitStrategyUpdate(event: StrategyUpdateEvent): void {
    this.strategyUpdate$.next(event);
  }

  emitStrategySignal(event: StrategySignalEvent): void {
    this.strategySignal$.next(event);
  }

  emitMaWatcherUpdate(event: MaWatcherUpdateEvent): void {
    this.maWatcherUpdate$.next(event);
  }

  emitMaCrossSignal(event: MaCrossSignalEvent): void {
    this.maCrossSignal$.next(event);
  }

  /** An order changed status or fill (a snapshot, safe to keep) */
  emitOrderStatus(order: Order): void {
    this.orderStatus$.next({ ...order });
  }

  // ─── observe (consumed by subscribers) ──────────────────

  get onRuleTriggered$(): Observable<RuleTriggeredEvent> {
    return this.ruleTriggered$.asObservable();
  }

  get onOrderAction$(): Observable<OrderActionEvent> {
    return this.orderAction$.asObservable();
  }

  get onRuleActivation$(): Observable<RuleActivationEvent> {
    return this.ruleActivation$.asObservable();
  }

  get onNotificationAction$(): Observable<NotificationActionEvent> {
    return this.notificationAction$.asObservable();
  }

  get onMarketUpdate$(): Observable<MarketUpdateEvent> {
    return this.marketUpdate$.asObservable();
  }

  get onStrategyUpdate$(): Observable<StrategyUpdateEvent> {
    return this.strategyUpdate$.asObservable();
  }

  get onStrategySignal$(): Observable<StrategySignalEvent> {
    return this.strategySignal$.asObservable();
  }

  get onMaWatcherUpdate$(): Observable<MaWatcherUpdateEvent> {
    return this.maWatcherUpdate$.asObservable();
  }

  get onMaCrossSignal$(): Observable<MaCrossSignalEvent> {
    return this.maCrossSignal$.asObservable();
  }

  get onOrderStatus$(): Observable<Order> {
    return this.orderStatus$.asObservable();
  }
}
