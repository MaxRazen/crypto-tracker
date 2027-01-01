<template>
  <div class="rounded-lg border border-design bg-semi-dark p-3">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 mb-2 text-xs text-secondary">
      <select v-model="timeframe" class="input-field !w-auto" aria-label="Timeframe">
        <option v-for="(_, t) in TIMEFRAME_SECONDS" :key="t" :value="t">{{ t }}</option>
      </select>
      <label class="flex items-center gap-2"><Toggle v-model="layers.rules" /> Rules</label>
      <label class="flex items-center gap-2"><Toggle v-model="layers.orders" /> Orders</label>
      <label class="flex items-center gap-2"
        ><Toggle v-model="layers.indicators" />
        Indicators</label
      >
      <template v-if="layers.indicators">
        <span v-for="(period, i) in periods" :key="i" class="flex items-center gap-1">
          <span class="w-3 h-0.5" :style="{ backgroundColor: MA_COLORS[i] }"></span>
          MA {{ period }}
        </span>
      </template>
      <span v-for="(price, label) in ohlc" :key="label">
        {{ label }} <span class="font-mono text-default">{{ price }}</span>
      </span>
      <span v-if="loading">Loading…</span>
    </div>
    <p v-if="candlesError" class="text-delete text-sm mb-2">Candles: {{ candlesError }}</p>
    <p v-if="ordersError" class="text-delete text-sm mb-2">Orders: {{ ordersError }}</p>
    <div ref="container" class="h-80"></div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, shallowRef, watch } from 'vue';
import {
  CandlestickSeries,
  createChart,
  createSeriesMarkers,
  LineSeries,
  LineStyle,
  type AutoscaleInfo,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Time,
} from 'lightweight-charts';
import { api } from '../api/api';
import type { ExchangeOrderDto, RuleDto } from '../api/gen/types.gen';
import Toggle from '../components/Toggle.vue';
import { useWsStream } from '../composables/useWsStream';
import { applyPrice, barTime, sma, TIMEFRAME_SECONDS, type Bar } from './chart-data';

const props = defineProps<{ pair: string; market: string; rules: RuleDto[] }>();

const BUY = '#26a69a';
const SELL = '#ef5350';
const NEUTRAL = '#9c9a92';
const MA_COLORS = ['#3987e5', '#c98500', '#d55181'];

const { prices, status } = useWsStream();

const container = ref<HTMLElement>();
const SETTINGS_KEY = `pair-chart:${props.pair}`;
const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
const timeframe = ref<string>(saved.timeframe ?? '1h');
const layers = reactive({ rules: true, orders: true, indicators: true, ...saved.layers });
const periods = ref([7, 25, 99]);
const loading = ref(true);
const candlesError = ref('');
const ordersError = ref('');
// The candle under the cursor, else the latest one
const hovered = shallowRef<CandlestickData>();
const latest = shallowRef<Bar>();
const ohlc = computed(() => {
  const bar = hovered.value ?? latest.value;
  if (!bar) return {};
  const formatter = candles.priceFormatter();
  return {
    O: formatter.format(bar.open),
    C: formatter.format(bar.close),
    L: formatter.format(bar.low),
    H: formatter.format(bar.high),
  };
});

let chart: IChartApi | null = null;
let candles: ISeriesApi<'Candlestick'>;
let markers: ISeriesMarkersPluginApi<Time>;
let maSeries: ISeriesApi<'Line'>[] = [];
let priceLines: IPriceLine[] = [];
let bars: Bar[] = [];
let orders: ExchangeOrderDto[] = [];
let oldestMs = 0;
let hasOlder = false;
let loadingOlder = false;

function toBars(rows: number[][], tf: string): Bar[] {
  return rows.map(([ms, open, high, low, close]) => ({
    time: barTime(ms, tf),
    open,
    high,
    low,
    close,
  }));
}

async function loadCandles() {
  const tf = timeframe.value;
  bars = []; // pauses live updates until the new bars are in
  loading.value = true;
  candlesError.value = '';
  try {
    const rows = await api.candles.list(props.pair, tf);
    if (!chart || tf !== timeframe.value) return;
    bars = toBars(rows, tf);
    oldestMs = rows[0]?.[0];
    hasOlder = rows.length > 0;
    // The library defaults to 2 decimals, which flattens cheap coins
    const precision = Math.max(0, ...bars.map((b) => (String(b.close).split('.')[1] ?? '').length));
    const priceFormat = { type: 'price' as const, precision, minMove: 10 ** -precision };
    chart.applyOptions({ timeScale: { timeVisible: tf !== '1d' } });
    candles.applyOptions({ priceFormat });
    for (const series of maSeries) series.applyOptions({ priceFormat });
    drawBars();
  } catch (e) {
    if (tf === timeframe.value) candlesError.value = (e as Error).message;
  } finally {
    if (tf === timeframe.value) loading.value = false;
  }
}

/** Older history, once the view gets near bars that lack enough data for the slowest MA. */
async function loadOlder() {
  if (!hasOlder || loadingOlder || !bars.length) return;
  const range = chart?.timeScale().getVisibleLogicalRange();
  if (!range || range.from > Math.max(...periods.value)) return;
  const tf = timeframe.value;
  const current = bars;
  loadingOlder = true;
  candlesError.value = '';
  try {
    const rows = await api.candles.list(props.pair, tf, oldestMs);
    // Otherwise replaced meanwhile by a timeframe switch or a reconnect
    if (chart && bars === current) {
      hasOlder = rows.length > 0;
      if (hasOlder) {
        oldestMs = rows[0][0];
        bars = [...toBars(rows, tf), ...bars];
        drawBars();
      }
    }
  } catch (e) {
    if (bars === current) candlesError.value = (e as Error).message;
    return; // the next scroll retries
  } finally {
    loadingOlder = false;
  }
  loadOlder(); // one page may not fill a zoomed-out view
}

function drawBars() {
  latest.value = bars[bars.length - 1];
  candles.setData(bars);
  maSeries.forEach((series, i) => {
    series.setData(sma(bars, periods.value[i]));
  });
  drawOverlays();
}

async function loadOrders() {
  try {
    ({ orders } = await api.orders.exchangeOrdersList({
      pair: props.pair,
      exchange: props.market,
    }));
    drawOverlays();
  } catch (e) {
    ordersError.value = (e as Error).message;
  }
}

function drawOverlays() {
  if (!chart || !bars.length) return;
  for (const line of priceLines) candles.removePriceLine(line);
  priceLines = [];
  // Prices the scale must keep in view, even when far from the candles
  const inView: number[] = [];

  if (layers.rules) {
    for (const rule of props.rules) {
      const side = rule.actions.find((a) => a.type === 'buy' || a.type === 'sell')?.type;
      for (const activator of rule.activators) {
        const price = Number(activator.value);
        if (activator.type !== 'price' || !price) continue;
        if (rule.active) inView.push(price);
        priceLines.push(
          candles.createPriceLine({
            price,
            color: side === 'buy' ? BUY : side === 'sell' ? SELL : NEUTRAL,
            lineWidth: 1,
            lineStyle: rule.active ? LineStyle.Solid : LineStyle.SparseDotted,
            title: `${rule.uid} ${activator.side === 'lte' ? '≤' : '≥'}`,
          }),
        );
      }
    }
  }

  if (layers.orders) {
    for (const order of orders) {
      if (order.status !== 'open' || !order.price) continue;
      inView.push(order.price);
      priceLines.push(
        candles.createPriceLine({
          price: order.price,
          color: order.side === 'buy' ? BUY : SELL,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          title: `${order.side} ${order.amount}`,
        }),
      );
    }
  }

  const filled = layers.orders ? orders.filter((o) => o.filled > 0) : [];
  markers.setMarkers(
    filled
      .map((o) => ({
        // A limit order fills later than it was placed
        time: barTime(o.lastTradeTimestamp ?? o.timestamp, timeframe.value),
        position: o.side === 'buy' ? ('belowBar' as const) : ('aboveBar' as const),
        shape: o.side === 'buy' ? ('arrowUp' as const) : ('arrowDown' as const),
        color: o.side === 'buy' ? BUY : SELL,
      }))
      .filter((m) => m.time >= bars[0].time)
      .sort((a, b) => a.time - b.time),
  );

  candles.applyOptions({
    autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
      const info = original();
      if (!info?.priceRange) return info;
      const { minValue, maxValue } = info.priceRange;
      return {
        ...info,
        priceRange: {
          minValue: Math.min(minValue, ...inView),
          maxValue: Math.max(maxValue, ...inView),
        },
      };
    },
  });
}

function onPrice(price: number | undefined) {
  if (price === undefined || !bars.length) return;
  const last = bars[bars.length - 1];
  const bar = applyPrice(last, price, barTime(Date.now(), timeframe.value));
  if (bar.time === last.time) bars[bars.length - 1] = bar;
  else bars.push(bar);
  latest.value = bar;
  candles.update(bar);
  maSeries.forEach((series, i) => {
    const [point] = sma(bars.slice(-periods.value[i]), periods.value[i]);
    if (point) series.update(point);
  });
}

watch(timeframe, () => {
  // A scrolled-back position means a different date on another timeframe
  chart?.timeScale().scrollToPosition(0, false);
  loadCandles();
});
watch([layers, () => props.rules], drawOverlays);
watch([timeframe, layers], () => {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ timeframe: timeframe.value, layers }));
});
watch(
  () => layers.indicators,
  (visible) => {
    for (const series of maSeries) series.applyOptions({ visible });
  },
);
watch(() => prices[props.pair.replace('-', '').toLowerCase()], onPrice);
// Bars missed while the stream was down
watch(status, (s) => {
  if (s === 'open') loadCandles();
});

onMounted(async () => {
  if (!container.value) return;
  chart = createChart(container.value, {
    autoSize: true,
    layout: { background: { color: 'transparent' }, textColor: NEUTRAL },
    grid: {
      vertLines: { color: 'rgba(222, 220, 209, 0.06)' },
      horzLines: { color: 'rgba(222, 220, 209, 0.06)' },
    },
    rightPriceScale: { borderVisible: false },
    timeScale: { borderVisible: false },
  });
  candles = chart.addSeries(CandlestickSeries, {
    upColor: BUY,
    downColor: SELL,
    wickUpColor: BUY,
    wickDownColor: SELL,
    borderVisible: false,
  });
  markers = createSeriesMarkers(candles);
  chart.timeScale().subscribeVisibleLogicalRangeChange(loadOlder);
  chart.subscribeCrosshairMove(({ seriesData }) => {
    hovered.value = seriesData.get(candles) as CandlestickData | undefined;
  });
  loadOrders();

  // Same averages the pair's MA watcher trades on; the defaults if it has none
  const watchers = await api.maWatcher.list().catch(() => []);
  if (!chart) return;
  periods.value = watchers.find((w) => w.pair === props.pair)?.periods ?? periods.value;
  maSeries = MA_COLORS.map((color) =>
    (chart as IChartApi).addSeries(LineSeries, {
      color,
      lineWidth: 2,
      visible: layers.indicators,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    }),
  );
  loadCandles();
});

onUnmounted(() => {
  chart?.remove();
  chart = null;
});
</script>
