<template>
  <div
    class="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
    @click.self="$emit('close')"
  >
    <div
      class="w-full max-w-2xl rounded-lg border border-design bg-card overflow-hidden shadow-xl max-h-[90vh] flex flex-col"
    >
      <div class="px-5 py-4 border-b border-design font-semibold text-lg text-header">
        {{ editing ? `Strategy — ${pair}` : 'New Strategy' }}
      </div>

      <div class="p-5 overflow-y-auto space-y-4">
        <div class="grid grid-cols-2 gap-3">
          <label class="block">
            <span class="text-xs font-medium text-secondary">Pair</span>
            <select
              v-model="pair"
              :disabled="editing"
              class="mt-1 w-full rounded border border-design bg-semi-dark text-default text-sm px-2 py-1.5 disabled:opacity-50"
            >
              <option v-for="p in PAIRS" :key="p" :value="p">{{ p }}</option>
            </select>
          </label>
          <label class="block">
            <span class="text-xs font-medium text-secondary">Mode</span>
            <select
              v-model="mode"
              class="mt-1 w-full rounded border border-design bg-semi-dark text-default text-sm px-2 py-1.5"
            >
              <option value="signal">signal — evaluate &amp; notify only</option>
              <option value="auto">auto — place orders</option>
            </select>
          </label>
        </div>

        <div v-for="group in paramGroups" :key="group.title">
          <div class="text-xs font-medium text-secondary uppercase tracking-wide mb-2">
            {{ group.title }}
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <label v-for="field in group.fields" :key="field.key" class="block" :title="field.hint">
              <span class="text-xs text-secondary">{{ field.label }}</span>
              <template v-if="field.type === 'select'">
                <select
                  v-model="form[field.key]"
                  class="mt-1 w-full rounded border border-design bg-semi-dark text-default text-sm px-2 py-1.5"
                >
                  <option v-for="o in field.options" :key="o" :value="o">{{ o }}</option>
                </select>
              </template>
              <template v-else>
                <input
                  v-model.number="form[field.key]"
                  type="number"
                  step="any"
                  class="mt-1 w-full rounded border border-design bg-semi-dark text-default text-sm px-2 py-1.5"
                >
              </template>
            </label>
          </div>
        </div>

        <div v-if="error" class="text-delete text-sm">{{ error }}</div>
      </div>

      <div class="px-5 py-4 border-t border-design flex gap-2 justify-end">
        <button
          class="inline-flex items-center justify-center px-4 py-2 text-sm font-medium rounded btn-secondary transition-colors"
          @click="$emit('close')"
        >
          Cancel
        </button>
        <button
          class="inline-flex items-center justify-center px-4 py-2 text-sm font-medium rounded btn-brand transition-colors"
          @click="save"
        >
          {{ editing ? 'Save' : 'Create' }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue';
import { PAIRS, TIMEFRAMES } from '../constants';
import type { StrategyMode, StrategyParams, StrategySnapshot } from './strategy.types';

const props = defineProps<{
  snapshot: StrategySnapshot | null;
  defaults: StrategyParams;
  currentParams?: StrategyParams | null;
}>();

const emit = defineEmits<{
  (e: 'save', payload: { pair: string; mode: StrategyMode; params: StrategyParams }): void;
  (e: 'close'): void;
}>();

const editing = !!props.snapshot;
const pair = ref(props.snapshot?.pair ?? PAIRS[0]);
const mode = ref<StrategyMode>(props.snapshot?.mode ?? 'signal');
const error = ref('');

const form = reactive<StrategyParams>({
  ...props.defaults,
  ...(props.currentParams ?? {}),
});

type Field = {
  key: keyof StrategyParams;
  label: string;
  hint?: string;
  type?: 'select';
  options?: string[];
};

const paramGroups: { title: string; fields: Field[] }[] = [
  {
    title: 'Timeframes',
    fields: [
      {
        key: 'regimeTimeframe',
        label: 'Regime TF',
        type: 'select',
        options: TIMEFRAMES,
        hint: 'Higher timeframe for trend filter',
      },
      {
        key: 'entryTimeframe',
        label: 'Entry TF',
        type: 'select',
        options: TIMEFRAMES,
        hint: 'Lower timeframe for entries/exits',
      },
    ],
  },
  {
    title: 'Regime Filter',
    fields: [
      { key: 'emaRegimeFast', label: 'EMA fast' },
      { key: 'emaRegimeSlow', label: 'EMA slow' },
      { key: 'adxPeriod', label: 'ADX period' },
      { key: 'adxEntryMin', label: 'ADX entry ≥' },
      { key: 'adxExitMin', label: 'ADX exit <' },
      { key: 'rsiPeriod', label: 'RSI period' },
    ],
  },
  {
    title: 'Entry Trigger',
    fields: [
      { key: 'emaFast', label: 'EMA fast' },
      { key: 'emaSlow', label: 'EMA slow' },
      {
        key: 'minStopDistancePct',
        label: 'Min stop dist %',
        hint: 'Volatility floor: skip entries when the stop distance is below this % of price (fee protection)',
      },
    ],
  },
  {
    title: 'Risk & Exits',
    fields: [
      { key: 'atrPeriod', label: 'ATR period' },
      { key: 'atrStopMultiplier', label: 'ATR stop ×' },
      { key: 'supertrendPeriod', label: 'Supertrend period' },
      { key: 'supertrendMultiplier', label: 'Supertrend ×' },
      { key: 'partialTakeProfitR', label: 'Partial TP at R' },
      { key: 'partialTakeProfitPct', label: 'Partial TP %' },
      { key: 'timeStopCandles', label: 'Time stop candles' },
      { key: 'timeStopMinR', label: 'Time stop min R' },
    ],
  },
  {
    title: 'Position Sizing',
    fields: [
      {
        key: 'riskPerTradePct',
        label: 'Risk / trade %',
        hint: '% of quote balance risked between entry and stop',
      },
      {
        key: 'maxPositionQuote',
        label: 'Max position (quote)',
        hint: 'Hard cap on position size in quote currency; also virtual equity in signal mode',
      },
    ],
  },
];

function save() {
  if (!pair.value) {
    error.value = 'Pair is required';
    return;
  }
  emit('save', { pair: pair.value, mode: mode.value, params: { ...form } });
}
</script>
