<template>
  <section class="rounded-lg border border-design bg-card p-4 min-w-0">
    <h3 class="text-sm font-semibold text-header m-0">Activity</h3>
    <p class="text-xs text-secondary mt-1 mb-3">
      Notes shared between you and the agent. It sees the latest 6 on every run.
    </p>

    <div v-if="error" class="text-delete mb-3" role="alert">{{ error }}</div>

    <form class="mb-3" @submit.prevent="add">
      <textarea
        v-model="draft"
        rows="2"
        maxlength="2000"
        placeholder="Leave a note for the agent"
        aria-label="New note"
        class="input-field"
      />
      <div class="flex justify-end mt-2">
        <button
          type="submit"
          class="px-4 py-2 text-sm font-medium rounded btn-brand transition-colors disabled:opacity-50"
          :disabled="busy || !draft.trim()"
        >
          Add
        </button>
      </div>
    </form>

    <div v-if="!notes.length" class="text-sm text-secondary">No notes yet.</div>
    <div v-for="n in notes" :key="n.id" class="border-t border-design py-3">
      <div class="flex items-center gap-2 text-xs text-secondary mb-1">
        <span class="px-2 py-0.5 rounded bg-semi-dark text-default">{{ n.actor }}</span>
        <span>#{{ n.id }}</span>
        <span>{{ formatTime(n.createdAt) }}</span>
        <template v-if="editing?.id !== n.id">
          <button class="ml-auto hover:text-default" @click="editing = { id: n.id, note: n.note }">
            Edit
          </button>
          <button class="text-delete" @click="deleteTarget = n">Delete</button>
        </template>
      </div>

      <form v-if="editing?.id === n.id" @submit.prevent="saveEdit">
        <textarea
          v-model="editing.note"
          rows="4"
          maxlength="2000"
          aria-label="Edit note"
          class="input-field"
        />
        <div class="flex gap-2 justify-end mt-2">
          <button
            type="button"
            class="px-4 py-2 text-sm font-medium rounded btn-secondary transition-colors"
            @click="editing = null"
          >
            Cancel
          </button>
          <button
            type="submit"
            class="px-4 py-2 text-sm font-medium rounded btn-brand transition-colors disabled:opacity-50"
            :disabled="busy || !editing.note.trim()"
          >
            Save
          </button>
        </div>
      </form>
      <div v-else class="text-sm whitespace-pre-wrap break-words">{{ n.note }}</div>
    </div>

    <div
      v-if="deleteTarget"
      class="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
      @click.self="deleteTarget = null"
    >
      <div
        class="w-full max-w-md rounded-lg border border-design bg-card overflow-hidden shadow-xl"
      >
        <div class="px-5 py-4 border-b border-design font-semibold text-lg text-header">
          Delete Note
        </div>
        <div class="p-5 text-default">Delete note #{{ deleteTarget.id }}?</div>
        <div class="px-5 py-4 border-t border-design flex gap-2 justify-end">
          <button
            class="inline-flex items-center justify-center px-4 py-2 text-sm font-medium rounded btn-secondary transition-colors"
            @click="deleteTarget = null"
          >
            Cancel
          </button>
          <button
            class="inline-flex items-center justify-center px-4 py-2 text-sm font-medium rounded btn-delete transition-colors"
            :disabled="busy"
            @click="doDelete"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api/api';
import type { AgentNote } from './agent.types';
import { formatTime } from './format-time';

const notes = ref<AgentNote[]>([]);
const draft = ref('');
const editing = ref<{ id: number; note: string } | null>(null);
const deleteTarget = ref<AgentNote | null>(null);
const busy = ref(false);
const error = ref('');

/** Runs a change, then reloads the list. False if it failed. */
async function run(action?: () => Promise<unknown>): Promise<boolean> {
  busy.value = true;
  error.value = '';
  try {
    await action?.();
    notes.value = await api.agent.notes();
    return true;
  } catch (e) {
    error.value = (e as Error).message || 'Failed to load or save notes';
    return false;
  } finally {
    busy.value = false;
  }
}

const fetchNotes = () => run();

async function add() {
  if (await run(() => api.agent.addNote(draft.value))) draft.value = '';
}

async function saveEdit() {
  const target = editing.value;
  if (target && (await run(() => api.agent.updateNote(target.id, target.note)))) {
    editing.value = null;
  }
}

async function doDelete() {
  const target = deleteTarget.value;
  if (!target) return;
  await run(() => api.agent.deleteNote(target.id));
  deleteTarget.value = null;
}

onMounted(fetchNotes);
defineExpose({ fetchNotes });
</script>
