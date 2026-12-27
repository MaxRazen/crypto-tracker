import {
  TALIB_NAME_MAP,
  TIMEFRAMES,
} from '../data-provider/data-provider.types';
import { Rule } from './rule.types';

const isNumeric = (v: unknown) =>
  v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v));

/**
 * The one rule validator, shared by REST and MCP. Returns human-readable
 * problems; an empty array means the rule is safe to load into the engine.
 */
export function validateRule(rule: Partial<Rule>): string[] {
  const errors: string[] = [];

  if (!rule.uid || typeof rule.uid !== 'string') errors.push('uid is required');
  if (!/^[A-Z0-9]+-[A-Z0-9]+$/.test(rule.pair ?? '')) {
    errors.push('pair must look like BASE-QUOTE, e.g. BTC-USDT');
  }

  if (rule.active !== undefined && typeof rule.active !== 'boolean') {
    errors.push('active must be true or false');
  }
  if (rule.note != null && typeof rule.note !== 'string') {
    errors.push('note must be a string');
  }

  if (!Array.isArray(rule.activators) || rule.activators.length === 0) {
    errors.push('at least one activator is required');
  } else {
    rule.activators.forEach((a, i) => {
      const at = `activators[${i}]`;
      const indicator = /^(\w+)\((\d+)\)$/.exec(a?.type ?? '');
      const knownType =
        a?.type === 'price' ||
        (indicator &&
          indicator[1].toLowerCase() in TALIB_NAME_MAP &&
          Number(indicator[2]) >= 2);
      if (!knownType) {
        errors.push(
          `${at}.type must be "price" or name(period) with name in ${Object.keys(TALIB_NAME_MAP).join(', ')}, e.g. rsi(14)`,
        );
      }
      if (a?.side !== 'lte' && a?.side !== 'gte') {
        errors.push(`${at}.side must be "lte" or "gte"`);
      }
      if (!isNumeric(a?.value)) errors.push(`${at}.value must be a number`);
      if (!TIMEFRAMES.includes(a?.timeframe)) {
        errors.push(`${at}.timeframe must be one of ${TIMEFRAMES.join(', ')}`);
      }
    });
  }

  if (!Array.isArray(rule.actions) || rule.actions.length === 0) {
    errors.push('at least one action is required');
  } else {
    rule.actions.forEach((a, i) => {
      const at = `actions[${i}]`;
      const c: any = a?.context ?? {};
      switch (a?.type) {
        case 'buy':
        case 'sell': {
          if (c.type !== 'market' && c.type !== 'limit') {
            errors.push(`${at}.context.type must be "market" or "limit"`);
          }
          // Market orders may omit the price: the trigger price is used
          const hasPrice = c.price !== undefined && c.price !== '';
          if (
            (c.type === 'limit' || hasPrice) &&
            !(isNumeric(c.price) && Number(c.price) > 0)
          ) {
            errors.push(`${at}.context.price must be a positive number`);
          }
          const q = c.quantity ?? {};
          if (q.type !== 'fixed' && q.type !== 'percent') {
            errors.push(
              `${at}.context.quantity.type must be "fixed" or "percent"`,
            );
          }
          if (
            !isNumeric(q.value) ||
            Number(q.value) <= 0 ||
            (q.type === 'percent' && Number(q.value) > 100)
          ) {
            errors.push(
              `${at}.context.quantity.value must be a positive number (at most 100 for percent)`,
            );
          }
          break;
        }
        case 'activate':
        case 'deactivate':
          if (!c.ruleUid || typeof c.ruleUid !== 'string') {
            errors.push(`${at}.context.ruleUid is required`);
          }
          break;
        case 'notification':
        case 'alert':
          if (!c.channel || typeof c.channel !== 'string') {
            errors.push(`${at}.context.channel is required`);
          }
          break;
        case 'run_agent':
          break;
        default:
          errors.push(
            `${at}.type must be one of buy, sell, activate, deactivate, notification, alert, run_agent`,
          );
      }
    });
  }

  return errors;
}
