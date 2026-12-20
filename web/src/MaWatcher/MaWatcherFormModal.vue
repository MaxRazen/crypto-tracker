<template>
  <div
    class="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
    @click.self="$emit('close')"
  >
    <div
      class="w-full max-w-xl rounded-lg border border-design bg-card overflow-hidden shadow-xl max-h-[90vh] flex flex-col"
    >
      <div class="px-5 py-4 border-b border-design font-semibold text-lg text-header">
        {{ editing ? `MA Watcher — ${pair}` : 'New MA Watcher' }}
      </div>

      <div class="p-5 overflow-y-auto space-y-4">
        <label class="block max-w-[50%]">
          <span class="text-xs font-medium text-secondary">Pair</span>
          <select
            v-model="pair"
            :disabled="editing"
            class="mt-1 w-full rounded border border-design bg-semi-dark text-default text-sm px-2 py-1.5 disabled:opacity-50"
          >
            <option v-for="p in PAIRS" :key="p" :value="p">{{ p }}</option>
          </select>
        </label>

        <div>
          <div class="text-xs font-medium text-secondary uppercase tracking-wide mb-2">
            SMA Periods (a, b, c)
          </div>
          <div class="grid grid-cols-3 gap-3">
            <label
              v-for="(name, i) in ['a (fast)', 'b (mid)', 'c (slow)']"
              :key="name"
              class="block"
            >
              <span class="text-xs text-secondary">{{ name }}</span>
              <input
                v-model.number="periods[i]"
                type="number"
                min="1"
                step="1"
                class="mt-1 w-full rounded border border-design bg-semi-dark text-default text-sm px-2 py-1.5"
              >
            </label>
          </div>
        </div>

        <div>
          <div class="text-xs font-medium text-secondary uppercase tracking-wide mb-2">
            Timeframes
          </div>
          <div class="flex flex-wrap gap-2">
            <label
              v-for="tf in TIMEFRAME_OPTIONS"
              :key="tf"
              :class="['px-2 py-1 rounded border text-sm cursor-pointer select-none', timeframes.includes(tf) ? 'border-[#2c84db] bg-[#2c84db]/20 text-default' : 'border-design bg-semi-dark text-secondary']"
            >
              <input type="checkbox" class="hidden" :value="tf" v-model="timeframes">
              {{ tf }}
            </label>
          </div>
        </div>

        <label class="block max-w-[50%]">
          <span class="text-xs font-medium text-secondary">Action timeframe</span>
          <select
            v-model="actionTimeframe"
            class="mt-1 w-full rounded border border-design bg-semi-dark text-default text-sm px-2 py-1.5"
          >
            <option v-for="tf in timeframes" :key="tf" :value="tf">{{ tf }}</option>
          </select>
          <span class="text-xs text-secondary"
            >Only crossings on this timeframe activate rules; the rest are informational.</span
          >
        </label>

        <div>
          <div class="text-xs font-medium text-secondary uppercase tracking-wide mb-2">
            Rule Links
            <span class="normal-case font-normal">(optional — empty means signal-only)</span>
          </div>
          <div class="space-y-3">
            <label class="block">
              <span class="text-xs text-secondary">Buy rule — a crosses above b</span>
              <select
                v-model="buyRuleUid"
                class="mt-1 w-full rounded border border-design bg-semi-dark text-default text-sm px-2 py-1.5"
              >
                <option :value="null">— none (signal only) —</option>
                <option v-for="r in pairRules" :key="r.uid" :value="r.uid">{{ r.uid }}</option>
              </select>
            </label>
            <label class="block">
              <span class="text-xs text-secondary"
                >Strong-buy rule — b crosses above c while a≥b</span
              >
              <select
                v-model="strongBuyRuleUid"
                class="mt-1 w-full rounded border border-design bg-semi-dark text-default text-sm px-2 py-1.5"
              >
                <option :value="null">— none (signal only) —</option>
                <option v-for="r in pairRules" :key="r.uid" :value="r.uid">{{ r.uid }}</option>
              </select>
            </label>
            <label class="block">
              <span class="text-xs text-secondary">Sell rule — b crosses back above a</span>
              <select
                v-model="sellRuleUid"
                class="mt-1 w-full rounded border border-design bg-semi-dark text-default text-sm px-2 py-1.5"
              >
                <option :value="null">— none (signal only) —</option>
                <option v-for="r in pairRules" :key="r.uid" :value="r.uid">{{ r.uid }}</option>
              </select>
            </label>
          </div>
          <div v-if="!pairRules.length" class="text-xs text-secondary mt-2">
            No rules found for {{ pair }} — create rules in the Rules tab first, then link them
            here.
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
import { computed, onMounted, ref } from 'vue';
import { api } from '../api/api';
import { PAIRS, TIMEFRAMES } from '../constants';
import type { MaWatcherSnapshot, UpdateMaWatcherPayload } from './ma-watcher.types';

const TIMEFRAME_OPTIONS = TIMEFRAMES.filter((tf) => tf !== '12m').concat('1d');

const props = defineProps<{ snapshot: MaWatcherSnapshot | null }>();

const emit = defineEmits<{
  (e: 'save', pair: string, payload: UpdateMaWatcherPayload): void;
  (e: 'close'): void;
}>();

const editing = !!props.snapshot;
const pair = ref(props.snapshot?.pair ?? PAIRS[0]);
const periods = ref<[number, number, number]>([...(props.snapshot?.periods ?? [7, 25, 99])]);
const timeframes = ref<string[]>([...(props.snapshot?.timeframes ?? ['5m', '15m', '1h'])]);
const actionTimeframe = ref(props.snapshot?.actionTimeframe ?? '15m');
const buyRuleUid = ref<string | null>(props.snapshot?.buyRuleUid ?? null);
const strongBuyRuleUid = ref<string | null>(props.snapshot?.strongBuyRuleUid ?? null);
const sellRuleUid = ref<string | null>(props.snapshot?.sellRuleUid ?? null);
const error = ref('');

type RuleRow = { uid: string; pair: string };
const rules = ref<RuleRow[]>([]);

const pairRules = computed(() => rules.value.filter((r) => r.pair === pair.value));

async function fetchRules() {
  try {
    rules.value = (await api.rules.list()) as unknown as RuleRow[];
  } catch {
    // rule links stay usable as free selects on retry; non-fatal
  }
}

function save() {
  const [a, b, c] = periods.value;
  if (!(a > 0 && b > 0 && c > 0 && a < b && b < c)) {
    error.value = 'Periods must be positive and ascending: a < b < c';
    return;
  }
  if (!timeframes.value.length) {
    error.value = 'Select at least one timeframe';
    return;
  }
  const action = timeframes.value.includes(actionTimeframe.value)
    ? actionTimeframe.value
    : timeframes.value[0];

  emit('save', pair.value, {
    periods: [a, b, c],
    timeframes: [...timeframes.value],
    actionTimeframe: action,
    buyRuleUid: buyRuleUid.value,
    strongBuyRuleUid: strongBuyRuleUid.value,
    sellRuleUid: sellRuleUid.value,
  });
}

onMounted(fetchRules);
</script>
