import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyPrice, barTime, sma } from '../src/Rules/chart-data.ts';

const bar = (time: number, close: number) => ({
  time,
  open: close,
  high: close,
  low: close,
  close,
});

test('barTime floors to the bar and shifts only intraday bars to local time', () => {
  const ms = Date.UTC(2026, 0, 2, 10, 47);
  assert.equal(barTime(ms, '1h', -120), Date.UTC(2026, 0, 2, 12) / 1000);
  assert.equal(barTime(ms, '1d', 300), Date.UTC(2026, 0, 2) / 1000);
});

test('applyPrice extends the current bar, opens a new one, and never goes back in time', () => {
  assert.deepEqual(applyPrice(bar(60, 10), 12, 60), {
    time: 60,
    open: 10,
    high: 12,
    low: 10,
    close: 12,
  });
  assert.deepEqual(applyPrice(bar(60, 10), 12, 120), bar(120, 12));
  assert.equal(applyPrice(bar(60, 10), 12, 0).time, 60);
});

test('sma starts at the first full window', () => {
  const bars = [1, 2, 3, 6].map((close, i) => bar(i, close));
  assert.deepEqual(sma(bars, 3), [
    { time: 2, value: 2 },
    { time: 3, value: 11 / 3 },
  ]);
  assert.deepEqual(sma(bars, 5), []);
});
