<template>
  <section class="rounded-lg border border-design bg-card p-4 min-w-0 lg:col-span-2">
    <h3 class="text-sm font-semibold text-header m-0">New agent token</h3>
    <p class="text-xs text-secondary mt-1 mb-3">
      Lets an AI agent connect over MCP. Valid for 90 days and shown only once.
    </p>

    <div v-if="error" class="text-delete mb-3" role="alert">{{ error }}</div>

    <form class="flex flex-wrap items-end gap-4" @submit.prevent="create">
      <div>
        <label for="agent-token-name" class="block text-xs font-medium text-secondary mb-1">
          Name
        </label>
        <input
          id="agent-token-name"
          v-model="name"
          required
          maxlength="40"
          pattern="[A-Za-z0-9_\-]+"
          title="Letters, digits, - or _"
          placeholder="nightly-review"
          autocomplete="off"
          class="input-field"
        >
      </div>
      <fieldset class="flex flex-wrap gap-4 border-0 p-0 m-0 py-2 text-sm">
        <legend class="sr-only">Permissions</legend>
        <label class="flex items-center gap-2">
          <input type="checkbox" checked disabled>
          Read and schedule runs
        </label>
        <label class="flex items-center gap-2">
          <input v-model="writeScopes" type="checkbox" value="rules:write">
          Change rules
        </label>
        <label class="flex items-center gap-2">
          <input v-model="writeScopes" type="checkbox" value="orders:write">
          Place and cancel orders
        </label>
      </fieldset>
      <button
        type="submit"
        class="ml-auto px-4 py-2 text-sm font-medium rounded btn-brand transition-colors disabled:opacity-50"
        :disabled="busy"
      >
        Create
      </button>
    </form>

    <div v-if="created" class="mt-3" role="status">
      <label for="agent-token-value" class="block text-xs font-medium text-secondary mb-1">
        Copy “{{ created.name }}” now, it cannot be shown again. Expires
        {{ formatTime(created.expiresAt) }}.
      </label>
      <div class="flex gap-2">
        <input
          id="agent-token-value"
          :value="created.token"
          readonly
          class="input-field font-mono"
          @focus="($event.target as HTMLInputElement).select()"
        >
        <button
          type="button"
          class="px-4 py-2 text-sm font-medium rounded btn-secondary transition-colors"
          @click="copy(created.token)"
        >
          {{ copied ? 'Copied' : 'Copy' }}
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { api } from '../api/api';
import type { AgentScope, CreatedAgentToken } from './agent.types';
import { formatTime } from './format-time';

const name = ref('');
const writeScopes = ref<AgentScope[]>([]);
const created = ref<CreatedAgentToken | null>(null);
const copied = ref(false);
const busy = ref(false);
const error = ref('');

async function create() {
  busy.value = true;
  error.value = '';
  try {
    // Without "read" the agent could not even fetch its prompt
    created.value = await api.agent.createToken(name.value, ['read', ...writeScopes.value]);
    copied.value = false;
    name.value = '';
    writeScopes.value = [];
  } catch (e) {
    error.value = (e as Error).message || 'Failed to create the token';
  } finally {
    busy.value = false;
  }
}

async function copy(token: string) {
  await navigator.clipboard.writeText(token);
  copied.value = true;
}
</script>
