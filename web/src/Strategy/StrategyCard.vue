<template>
  <div class="rounded-lg border border-design bg-card p-4 flex flex-col gap-3">
    <!-- Header: pair, price, on/off -->
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="px-2 py-0.5 rounded bg-semi-dark text-sm font-semibold text-header"
          >{{ snapshot.pair }}</span
        >
        <span v-if="snapshot.price !== null" class="text-sm font-mono text-default"
          >{{ fmt(snapshot.price) }}</span
        >
        <span
          :class="['inline-block px-2 py-0.5 text-xs font-medium rounded-full', snapshot.mode === 'auto' ? 'bg-amber-500/20 text-amber-400' : 'bg-[#2c84db]/20 text-[#2c84db]']"
          :title="snapshot.mode === 'auto' ? 'Places real orders (when app runs in live mode)' : 'Signals only — virtual position'"
        >
          {{ snapshot.mode }}
        </span>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-xs text-secondary">{{ snapshot.enabled ? 'On' : 'Off' }}</span>
        <Toggle :model-value="snapshot.enabled" @update:model-value="$emit('toggle', $event)" />
      </div>
    </div>

    <!-- Regime (higher timeframe) -->
    <div class="rounded border border-design bg-semi-dark/40 p-2">
      <div class="flex items-center justify-between mb-1.5">
        <span class="text-xs font-medium text-secondary uppercase tracking-wide"
          >Regime · {{ regimeTf }}</span
        >
        <span
          :class="['px-2 py-0.5 text-xs font-medium rounded-full', snapshot.regime?.ok ? 'bg-green-500/20 text-green-400' : 'bg-semi-dark text-secondary']"
        >
          {{ snapshot.regime ? (snapshot.regime.ok ? 'LONG ALLOWED' : 'BLOCKED') : 'NO DATA' }}
        </span>
      </div>
      <div v-if="snapshot.regime" class="grid grid-cols-3 gap-2 text-sm">
        <div
          :title="`EMA${params?.emaRegimeFast ?? 50} ${fmt(snapshot.regime.emaFast)} vs EMA${params?.emaRegimeSlow ?? 200} ${fmt(snapshot.regime.emaSlow)}`"
        >
          <span :class="dot(snapshot.regime.trendUp)"></span>
          <span class="text-secondary text-xs">Trend</span>
          <div class="text-default">{{ snapshot.regime.trendUp ? 'Up' : 'Down' }}</div>
        </div>
        <div title="ADX trend strength">
          <span :class="dot(snapshot.regime.trending)"></span>
          <span class="text-secondary text-xs">ADX</span>
          <div class="text-default">{{ fmt(snapshot.regime.adx, 1) }}</div>
        </div>
        <div title="RSI > 50 required for longs">
          <span :class="dot(snapshot.regime.momentumOk)"></span>
          <span class="text-secondary text-xs">RSI</span>
          <div class="text-default">{{ fmt(snapshot.regime.rsi, 1) }}</div>
        </div>
      </div>
    </div>

    <!-- Entry (lower timeframe) -->
    <div class="rounded border border-design bg-semi-dark/40 p-2">
      <div class="flex items-center justify-between mb-1.5">
        <span class="text-xs font-medium text-secondary uppercase tracking-wide"
          >Entry · {{ entryTf }}</span
        >
        <span
          v-if="snapshot.entry?.crossedUp"
          class="px-2 py-0.5 text-xs font-medium rounded-full bg-green-500/20 text-green-400"
        >
          EMA CROSS ↑
        </span>
      </div>
      <div v-if="snapshot.entry" class="grid grid-cols-3 gap-2 text-sm">
        <div :title="`EMA${params?.emaFast ?? 9}/${params?.emaSlow ?? 21}`">
          <span class="text-secondary text-xs">EMA f/s</span>
          <div class="text-default font-mono text-xs leading-5">
            {{ fmt(snapshot.entry.emaFast) }}<br>{{ fmt(snapshot.entry.emaSlow) }}
          </div>
        </div>
        <div
          title="Stop distance (ATR multiple) as % of price — must clear the volatility floor so fees don't eat the edge"
        >
          <span :class="dot(snapshot.entry.volatilityOk)"></span>
          <span class="text-secondary text-xs">Stop dist</span>
          <div class="text-default">{{ fmt(snapshot.entry.stopDistancePct, 2) }}%</div>
        </div>
        <div title="Supertrend trailing line">
          <span :class="dot(snapshot.entry.supertrendDirection === 'up')"></span>
          <span class="text-secondary text-xs">Supertrend</span>
          <div class="text-default">{{ fmt(snapshot.entry.supertrend) }}</div>
        </div>
      </div>
      <div v-else class="text-xs text-secondary">Waiting for data…</div>
    </div>

    <!-- Position -->
    <div class="rounded border border-design bg-semi-dark/40 p-2">
      <div class="flex items-center justify-between mb-1.5">
        <span class="text-xs font-medium text-secondary uppercase tracking-wide">Position</span>
        <span
          :class="['px-2 py-0.5 text-xs font-medium rounded-full', position ? 'bg-green-500/20 text-green-400' : 'bg-semi-dark text-secondary']"
        >
          {{ position ? (position.virtual ? 'LONG (virtual)' : 'LONG') : 'FLAT' }}
        </span>
      </div>
      <div v-if="position" class="grid grid-cols-4 gap-2 text-sm">
        <div>
          <span class="text-secondary text-xs">Entry</span>
          <div class="text-default font-mono text-xs">{{ fmt(position.entryPrice) }}</div>
        </div>
        <div>
          <span class="text-secondary text-xs">Stop</span>
          <div class="text-default font-mono text-xs">{{ fmt(position.stop) }}</div>
        </div>
        <div>
          <span class="text-secondary text-xs">uPnL</span>
          <div :class="pnlClass">{{ fmt(snapshot.unrealizedPnlPct, 2) }}%</div>
        </div>
        <div title="Profit in R multiples (1R = initial risk)">
          <span class="text-secondary text-xs">R</span>
          <div :class="pnlClass">{{ fmt(snapshot.unrealizedR, 2) }}</div>
        </div>
      </div>
    </div>

    <!-- Recent signals -->
    <div v-if="snapshot.signals.length" class="text-xs space-y-1">
      <div class="text-secondary font-medium uppercase tracking-wide">Signals</div>
      <div
        v-for="(s, i) in snapshot.signals.slice(0, 5)"
        :key="i"
        class="flex items-center gap-2 text-default"
        :title="s.reason"
      >
        <span class="text-secondary whitespace-nowrap">{{ time(s.timestamp) }}</span>
        <span :class="s.side === 'buy' ? 'text-green-400' : 'text-red-400'">{{ s.type }}</span>
        <span class="font-mono">@ {{ fmt(s.price) }}</span>
        <span v-if="!s.executed" class="text-secondary">(signal only)</span>
      </div>
    </div>

    <!-- Actions -->
    <div class="flex gap-2 mt-auto pt-1">
      <button
        class="inline-flex items-center justify-center px-2 py-1 text-xs font-medium rounded btn-secondary transition-colors"
        @click="$emit('edit')"
      >
        Edit Params
      </button>
      <button
        class="inline-flex items-center justify-center px-2 py-1 text-xs font-medium rounded btn-delete transition-colors ml-auto"
        @click="$emit('delete')"
      >
        Delete
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import Toggle from '../components/Toggle.vue';
import type { StrategyParams, StrategySnapshot } from './strategy.types';

const props = defineProps<{
  snapshot: StrategySnapshot;
  params?: StrategyParams | null;
}>();

defineEmits<{
  (e: 'toggle', enabled: boolean): void;
  (e: 'edit'): void;
  (e: 'delete'): void;
}>();

const position = computed(() => props.snapshot.state?.position ?? null);
const regimeTf = computed(() => props.params?.regimeTimeframe ?? '1h');
const entryTf = computed(() => props.params?.entryTimeframe ?? '15m');

const pnlClass = computed(() => {
  const r = props.snapshot.unrealizedR;
  if (r === null) return 'text-default';
  return r >= 0 ? 'text-green-400' : 'text-red-400';
});

function dot(ok: boolean): string {
  return `inline-block w-1.5 h-1.5 rounded-full mr-1 ${ok ? 'bg-green-400' : 'bg-red-400'}`;
}

function fmt(n: number | null | undefined, digits?: number): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (digits !== undefined) return n.toFixed(digits);
  if (Math.abs(n) >= 1000) return n.toFixed(1);
  if (Math.abs(n) >= 1) return n.toFixed(2);
  return n.toPrecision(4);
}

function time(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
</script>
