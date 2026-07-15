<template>
  <div>
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 class="text-lg font-semibold m-0 text-header">Strategy — Trend Pullback</h2>
      <div class="flex items-center gap-2">
        <button
          class="inline-flex items-center justify-center px-3 py-2 text-sm font-medium rounded btn-secondary transition-colors disabled:opacity-50"
          :disabled="loading"
          @click="fetchStrategies"
        >
          ↺ Refresh
        </button>
        <button
          class="inline-flex items-center justify-center px-4 py-2 text-sm font-medium rounded btn-brand transition-colors"
          @click="openCreate"
        >
          + Add Strategy
        </button>
      </div>
    </div>

    <div v-if="error" class="text-delete p-4">{{ error }}</div>

    <div
      v-if="!snapshots.length && !loading"
      class="rounded-lg border border-design bg-card p-4 text-center text-secondary"
    >
      No strategies yet. Add one to start watching a pair — strategies are created switched off,
      in signal-only mode.
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <StrategyCard
        v-for="snap in snapshots"
        :key="snap.pair"
        :snapshot="snap"
        :params="snap.params"
        @toggle="toggle(snap, $event)"
        @edit="openEdit(snap)"
        @delete="confirmDelete(snap)"
      />
    </div>

    <StrategyFormModal
      v-if="showModal && defaults"
      :snapshot="editingSnapshot"
      :defaults="defaults"
      :current-params="editingSnapshot?.params"
      @save="handleSave"
      @close="closeModal"
    />

    <div
      v-if="deleteTarget"
      class="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
      @click.self="deleteTarget = null"
    >
      <div class="w-full max-w-md rounded-lg border border-design bg-card overflow-hidden shadow-xl">
        <div class="px-5 py-4 border-b border-design font-semibold text-lg text-header">
          Delete Strategy
        </div>
        <div class="p-5 text-default">
          Delete the strategy for <strong>{{ deleteTarget?.pair }}</strong>?
          <div
            v-if="deleteTarget?.state?.status === 'long'"
            class="mt-2 text-sm text-delete"
          >
            Warning: this strategy holds a position. Deleting it stops position management —
            it does not close the position.
          </div>
        </div>
        <div class="px-5 py-4 border-t border-design flex gap-2 justify-end">
          <button
            class="inline-flex items-center justify-center px-4 py-2 text-sm font-medium rounded btn-secondary transition-colors"
            @click="deleteTarget = null"
          >
            Cancel
          </button>
          <button
            class="inline-flex items-center justify-center px-4 py-2 text-sm font-medium rounded btn-delete transition-colors"
            @click="doDelete"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { api } from '../api/api';
import { useWsStream } from '../composables/useWsStream';
import StrategyCard from './StrategyCard.vue';
import StrategyFormModal from './StrategyFormModal.vue';
import type { StrategyParams, StrategySnapshot } from './strategy.types';

const { connect, disconnect, subscribe, unsubscribe } = useWsStream();

const snapshots = ref<StrategySnapshot[]>([]);
const defaults = ref<StrategyParams | null>(null);
const loading = ref(true);
const error = ref('');
const showModal = ref(false);
const editingSnapshot = ref<StrategySnapshot | null>(null);
const deleteTarget = ref<StrategySnapshot | null>(null);

function onStrategyUpdate(snap: StrategySnapshot) {
  const idx = snapshots.value.findIndex((s) => s.pair === snap.pair);
  if (idx >= 0) {
    snapshots.value[idx] = snap;
  } else {
    snapshots.value.push(snap);
  }
}

async function fetchStrategies() {
  loading.value = true;
  error.value = '';
  try {
    snapshots.value = await api.strategy.list();
  } catch (e) {
    error.value = (e as Error).message || 'Failed to load strategies';
  } finally {
    loading.value = false;
  }
}

async function fetchDefaults() {
  try {
    defaults.value = await api.strategy.defaults();
  } catch (e) {
    error.value = (e as Error).message || 'Failed to load defaults';
  }
}

async function toggle(snap: StrategySnapshot, enabled: boolean) {
  error.value = '';
  try {
    await api.strategy.update(snap.pair, { enabled });
    await fetchStrategies();
  } catch (e) {
    error.value = (e as Error).message || 'Failed to update strategy';
  }
}

function openCreate() {
  editingSnapshot.value = null;
  showModal.value = true;
}

function openEdit(snap: StrategySnapshot) {
  editingSnapshot.value = snap;
  showModal.value = true;
}

function closeModal() {
  showModal.value = false;
  editingSnapshot.value = null;
}

async function handleSave(payload: {
  pair: string;
  mode: 'signal' | 'auto';
  params: StrategyParams;
}) {
  error.value = '';
  try {
    if (editingSnapshot.value) {
      await api.strategy.update(payload.pair, {
        mode: payload.mode,
        params: payload.params,
      });
    } else {
      await api.strategy.create(payload);
    }
    closeModal();
    await fetchStrategies();
  } catch (e) {
    error.value = (e as Error).message || 'Failed to save strategy';
  }
}

function confirmDelete(snap: StrategySnapshot) {
  deleteTarget.value = snap;
}

async function doDelete() {
  if (!deleteTarget.value) return;
  error.value = '';
  try {
    await api.strategy.delete(deleteTarget.value.pair);
    deleteTarget.value = null;
    await fetchStrategies();
  } catch (e) {
    error.value = (e as Error).message || 'Failed to delete strategy';
  }
}

onMounted(() => {
  connect();
  subscribe('strategy_update', onStrategyUpdate);
  fetchStrategies();
  fetchDefaults();
});

onUnmounted(() => {
  unsubscribe('strategy_update', onStrategyUpdate);
  disconnect();
});
</script>
