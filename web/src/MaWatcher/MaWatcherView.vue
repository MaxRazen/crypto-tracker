<template>
  <div>
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 class="text-lg font-semibold m-0 text-header">MA Watch — Triple MA Crossings</h2>
      <div class="flex items-center gap-2">
        <button
          class="inline-flex items-center justify-center px-3 py-2 text-sm font-medium rounded btn-secondary transition-colors disabled:opacity-50"
          :disabled="loading"
          @click="fetchWatchers"
        >
          ↺ Refresh
        </button>
        <button
          class="inline-flex items-center justify-center px-4 py-2 text-sm font-medium rounded btn-brand transition-colors"
          @click="openCreate"
        >
          + Add Watcher
        </button>
      </div>
    </div>

    <div v-if="error" class="text-delete p-4">{{ error }}</div>

    <div
      v-if="!snapshots.length && !loading"
      class="rounded-lg border border-design bg-card p-4 text-center text-secondary"
    >
      No MA watchers yet. Add one to monitor MA(7,25,99) crossings per timeframe — link one-shot
      rules to turn crossings into orders.
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <MaWatcherCard
        v-for="snap in snapshots"
        :key="snap.pair"
        :snapshot="snap"
        @toggle="toggle(snap, $event)"
        @edit="openEdit(snap)"
        @delete="confirmDelete(snap)"
      />
    </div>

    <MaWatcherFormModal
      v-if="showModal"
      :snapshot="editingSnapshot"
      @save="handleSave"
      @close="closeModal"
    />

    <div
      v-if="deleteTarget"
      class="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
      @click.self="deleteTarget = null"
    >
      <div
        class="w-full max-w-md rounded-lg border border-design bg-card overflow-hidden shadow-xl"
      >
        <div class="px-5 py-4 border-b border-design font-semibold text-lg text-header">
          Delete MA Watcher
        </div>
        <div class="p-5 text-default">
          Delete the MA watcher for <strong>{{ deleteTarget?.pair }}</strong>? Linked rules are not
          affected.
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
import MaWatcherCard from './MaWatcherCard.vue';
import MaWatcherFormModal from './MaWatcherFormModal.vue';
import type { MaWatcherSnapshot, UpdateMaWatcherPayload } from './ma-watcher.types';

const { connect, disconnect, subscribe, unsubscribe } = useWsStream();

const snapshots = ref<MaWatcherSnapshot[]>([]);
const loading = ref(true);
const error = ref('');
const showModal = ref(false);
const editingSnapshot = ref<MaWatcherSnapshot | null>(null);
const deleteTarget = ref<MaWatcherSnapshot | null>(null);

function onWatcherUpdate(snap: MaWatcherSnapshot) {
  const idx = snapshots.value.findIndex((s) => s.pair === snap.pair);
  if (idx >= 0) {
    snapshots.value[idx] = snap;
  } else {
    snapshots.value.push(snap);
  }
}

async function fetchWatchers() {
  loading.value = true;
  error.value = '';
  try {
    snapshots.value = await api.maWatcher.list();
  } catch (e) {
    error.value = (e as Error).message || 'Failed to load MA watchers';
  } finally {
    loading.value = false;
  }
}

async function toggle(snap: MaWatcherSnapshot, enabled: boolean) {
  error.value = '';
  try {
    await api.maWatcher.update(snap.pair, { enabled });
    await fetchWatchers();
  } catch (e) {
    error.value = (e as Error).message || 'Failed to update watcher';
  }
}

function openCreate() {
  editingSnapshot.value = null;
  showModal.value = true;
}

function openEdit(snap: MaWatcherSnapshot) {
  editingSnapshot.value = snap;
  showModal.value = true;
}

function closeModal() {
  showModal.value = false;
  editingSnapshot.value = null;
}

async function handleSave(pair: string, payload: UpdateMaWatcherPayload) {
  error.value = '';
  try {
    if (editingSnapshot.value) {
      await api.maWatcher.update(pair, payload);
    } else {
      await api.maWatcher.create({ pair, ...payload });
    }
    closeModal();
    await fetchWatchers();
  } catch (e) {
    error.value = (e as Error).message || 'Failed to save watcher';
  }
}

function confirmDelete(snap: MaWatcherSnapshot) {
  deleteTarget.value = snap;
}

async function doDelete() {
  if (!deleteTarget.value) return;
  error.value = '';
  try {
    await api.maWatcher.delete(deleteTarget.value.pair);
    deleteTarget.value = null;
    await fetchWatchers();
  } catch (e) {
    error.value = (e as Error).message || 'Failed to delete watcher';
  }
}

onMounted(() => {
  connect();
  subscribe('ma_watcher_update', onWatcherUpdate);
  fetchWatchers();
});

onUnmounted(() => {
  unsubscribe('ma_watcher_update', onWatcherUpdate);
  disconnect();
});
</script>
