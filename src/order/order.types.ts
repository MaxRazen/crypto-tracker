export type Quantity = {
  type: 'fixed' | 'percent';
  value: string;
};

export type OrderSource = 'manual' | 'rule' | 'strategy' | 'agent';

export type Order = {
  uid: string;
  pair: string;
  price: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  quantity: Quantity;
  // Order Processing
  placedAt?: number;
  submittedAt?: number;
  status?: 'new' | 'pending' | 'failed' | 'completed' | 'cancelled';
  errorMessage?: string;
  externalUid?: string;
  actionId?: string;
  filledQuantity?: number;
  completedAt?: number;
  source?: OrderSource;
  /** quantity × price in quote currency, set when the order is submitted */
  notional?: number;
};

/** An order placed explicitly (WebUI or agent) rather than by a rule */
export type ManualOrder = Pick<Order, 'pair' | 'side' | 'type' | 'quantity'> & {
  price?: string;
  /** Caller-chosen id: placing twice with the same id returns the first order */
  clientOrderId: string;
};
