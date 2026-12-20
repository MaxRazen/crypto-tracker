<template>
  <div class="rounded-lg border border-design bg-card p-4 flex flex-col gap-3">
    <!-- Header -->
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="px-2 py-0.5 rounded bg-semi-dark text-sm font-semibold text-header"
          >{{ snapshot.pair }}</span
        >
        <span v-if="snapshot.price !== null" class="text-sm font-mono text-default"
          >{{ fmt(snapshot.price) }}</span
        >
        <span class="px-2 py-0.5 rounded bg-semi-dark text-xs text-secondary">
          MA({{ snapshot.periods.join(',') }})
        </span>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-xs text-secondary">{{ snapshot.enabled ? 'On' : 'Off' }}</span>
        <Toggle :model-value="snapshot.enabled" @update:model-value="$emit('toggle', $event)" />
      </div>
    </div>

    <!-- Timeframe cells -->
    <div class="flex flex-wrap gap-2">
      <div
        v-for="s in snapshot.states"
        :key="s.timeframe"
        :class="['rounded border p-2 min-w-[7rem] flex-1', cellClass(s.state), s.timeframe === snapshot.actionTimeframe ? 'ring-1 ring-[#2c84db]' : '']"
        :title="cellTitle(s)"
      >
        <div class="flex items-center justify-between mb-1">
          <span class="text-xs font-semibold">{{ s.timeframe }}</span>
          <span
            v-if="s.timeframe === snapshot.actionTimeframe"
            class="text-[10px] text-[#2c84db] font-medium"
            title="Action timeframe — crossings here activate the linked rules"
          >
            ACTION
          </span>
        </div>
        <div class="text-xs font-medium mb-1">{{ stateLabel(s.state) }}</div>
        <div class="font-mono text-[10px] leading-4 opacity-80">
          <div>a {{ fmt(s.ma[0]) }}</div>
          <div>b {{ fmt(s.ma[1]) }}</div>
          <div>c {{ fmt(s.ma[2]) }}</div>
        </div>
        <div v-if="s.lastCross" class="text-[10px] mt-1 opacity-70">
          {{ s.lastCross.type }}
          · {{ time(s.lastCross.timestamp) }}
        </div>
      </div>
    </div>

    <!-- Rule links -->
    <div class="text-xs text-secondary flex flex-wrap gap-x-4 gap-y-1">
      <span>Buy: <span class="text-default font-mono">{{ snapshot.buyRuleUid || '—' }}</span></span>
      <span
        >Strong:
        <span class="text-default font-mono">{{ snapshot.strongBuyRuleUid || '—' }}</span></span
      >
      <span
        >Sell: <span class="text-default font-mono">{{ snapshot.sellRuleUid || '—' }}</span></span
      >
    </div>

    <!-- Recent signals -->
    <div v-if="snapshot.signals.length" class="text-xs space-y-1">
      <div class="text-secondary font-medium uppercase tracking-wide">Crossings</div>
      <div
        v-for="(s, i) in snapshot.signals.slice(0, 5)"
        :key="i"
        class="flex items-center gap-2 text-default"
      >
        <span class="text-secondary whitespace-nowrap">{{ time(s.timestamp) }}</span>
        <span class="px-1 rounded bg-semi-dark">{{ s.timeframe }}</span>
        <span :class="s.side === 'buy' ? 'text-green-400' : 'text-red-400'">{{ s.type }}</span>
        <span class="font-mono">@ {{ fmt(s.price) }}</span>
        <span v-if="s.activated" class="text-green-400" :title="`Activated rule ${s.ruleUid}`"
          >→ rule ✓</span
        >
        <span
          v-else-if="s.actionable && s.ruleUid"
          class="text-red-400"
          :title="`Failed to activate ${s.ruleUid}`"
          >→ rule ✗</span
        >
      </div>
    </div>

    <!-- Actions -->
    <div class="flex gap-2 mt-auto pt-1">
      <button
        class="inline-flex items-center justify-center px-2 py-1 text-xs font-medium rounded btn-secondary transition-colors"
        @click="$emit('edit')"
      >
        Edit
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
import Toggle from '../components/Toggle.vue';
import type { MaCellState, MaTimeframeState, MaWatcherSnapshot } from './ma-watcher.types';

defineProps<{ snapshot: MaWatcherSnapshot }>();

defineEmits<{
  (e: 'toggle', enabled: boolean): void;
  (e: 'edit'): void;
  (e: 'delete'): void;
}>();

function cellClass(state: MaCellState): string {
  switch (state) {
    case 'strong':
      return 'border-green-400/60 bg-green-500/25 text-green-300';
    case 'green':
      return 'border-green-500/30 bg-green-500/10 text-green-400';
    case 'red':
      return 'border-red-500/30 bg-red-500/10 text-red-400';
    default:
      return 'border-design bg-semi-dark/40 text-secondary';
  }
}

function stateLabel(state: MaCellState): string {
  switch (state) {
    case 'strong':
      return 'STRONG a≥b≥c';
    case 'green':
      return 'GREEN a≥b';
    case 'red':
      return 'RED a<b';
    default:
      return 'NO DATA';
  }
}

function cellTitle(s: MaTimeframeState): string {
  return `MA a=${fmt(s.ma[0])} b=${fmt(s.ma[1])} c=${fmt(s.ma[2])}`;
}

function fmt(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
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
