<template>
  <div>
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 class="text-lg font-semibold m-0 text-header">Agent</h2>
      <button
        class="inline-flex items-center justify-center px-3 py-2 text-sm font-medium rounded btn-secondary transition-colors disabled:opacity-50"
        :disabled="loading"
        @click="refresh"
      >
        ↺ Refresh
      </button>
    </div>

    <div v-if="error" class="text-delete p-4" role="alert">{{ error }}</div>

    <div v-if="settings" class="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      <!-- Schedule -->
      <section class="rounded-lg border border-design bg-card p-4">
        <div class="flex items-center justify-between gap-2 mb-3">
          <h3 class="text-sm font-semibold text-header m-0">Scheduled runs</h3>
          <div class="flex items-center gap-2">
            <span class="text-xs text-secondary">{{ settings.enabled ? 'On' : 'Off' }}</span>
            <Toggle
              :key="toggleKey"
              :model-value="settings.enabled"
              aria-label="Scheduled runs"
              :disabled="saving"
              @update:model-value="toggle"
            />
          </div>
        </div>

        <form class="mb-3" @submit.prevent="save({ cron: cron.trim() || null })">
          <label for="agent-cron" class="block text-xs font-medium text-secondary mb-1">
            Repeat (cron, UTC)
          </label>
          <div class="flex gap-2">
            <input
              id="agent-cron"
              v-model="cron"
              placeholder="0 8 * * *"
              class="input-field font-mono"
            >
            <button
              type="submit"
              class="px-4 py-2 text-sm font-medium rounded btn-brand transition-colors disabled:opacity-50"
              :disabled="saving || cron.trim() === (settings.cron ?? '')"
            >
              Save
            </button>
          </div>
          <div class="text-xs text-secondary mt-1">
            Minute, hour, day, month, weekday. Leave empty for no repeat.
          </div>
        </form>

        <form class="mb-3" @submit.prevent="save({ runAt: new Date(runAt).toISOString() })">
          <label for="agent-run-at" class="block text-xs font-medium text-secondary mb-1">
            Run once at (your local time)
          </label>
          <div class="flex gap-2">
            <input
              id="agent-run-at"
              v-model="runAt"
              type="datetime-local"
              required
              class="input-field scheme-dark"
            >
            <button
              type="submit"
              class="px-4 py-2 text-sm font-medium rounded btn-brand transition-colors disabled:opacity-50"
              :disabled="saving || !runAt"
            >
              Set
            </button>
          </div>
        </form>

        <dl class="rounded-md bg-semi-dark px-4 py-3 text-sm m-0 space-y-1">
          <div class="flex items-center justify-between gap-2">
            <dt class="text-secondary">Next repeat</dt>
            <dd class="m-0">{{ due(settings.cronNextAt) }}</dd>
          </div>
          <div class="flex items-center justify-between gap-2">
            <dt class="text-secondary">One-off run</dt>
            <dd class="m-0">
              {{ due(settings.runAt) }}
              <button
                v-if="settings.runAt"
                class="ml-2 text-xs text-delete"
                :disabled="saving"
                @click="save({ runAt: null })"
              >
                Cancel
              </button>
            </dd>
          </div>
          <div class="flex items-center justify-between gap-2">
            <dt class="text-secondary">Run asked for by a rule</dt>
            <dd class="m-0">{{ due(settings.ruleRunAt) }}</dd>
          </div>
          <div class="flex items-center justify-between gap-2">
            <dt class="text-secondary">Last started</dt>
            <dd class="m-0">{{ settings.lastRunAt ? formatTime(settings.lastRunAt) : '—' }}</dd>
          </div>
        </dl>
      </section>

      <AgentNotes ref="notes" />

      <!-- Failed runs -->
      <section class="rounded-lg border border-design bg-card p-4 min-w-0 lg:col-span-2">
        <h3 class="text-sm font-semibold text-header m-0 mb-3">Failed runs</h3>
        <div v-if="!runLogs.length" class="text-sm text-secondary">No failed runs.</div>
        <details v-for="log in runLogs" :key="log.id" class="border-t border-design py-2">
          <summary class="text-sm cursor-pointer">
            {{ formatTime(log.createdAt) }}
            <span class="text-secondary">· exit code {{ log.exitCode }}</span>
          </summary>
          <pre
            class="mt-2 p-3 rounded bg-semi-dark text-xs overflow-auto max-h-96 whitespace-pre-wrap break-words"
          >{{ log.output || '(no output)' }}</pre>
        </details>
      </section>

      <!-- Prompt -->
      <form
        class="rounded-lg border border-design bg-card p-4 lg:col-span-2"
        @submit.prevent="save({ prompt })"
      >
        <label for="agent-prompt" class="block text-sm font-semibold text-header mb-3">
          Prompt
        </label>
        <textarea
          id="agent-prompt"
          v-model="prompt"
          rows="12"
          maxlength="20000"
          placeholder="What the agent should do on every run"
          class="input-field font-mono"
          aria-describedby="agent-prompt-help"
        />
        <div id="agent-prompt-help" class="text-xs text-secondary mt-2">
          Placeholders, filled in each time the agent reads the prompt:
          <ul class="list-disc pl-5 mt-1 mb-0 space-y-0.5">
            <li><code>&#123;&#123;now&#125;&#125;</code> – current time, UTC</li>
            <li>
              <code>&#123;&#123;lastRun&#125;&#125;</code>
              – when the previous run started, UTC, or “never”
            </li>
            <li><code>&#123;&#123;balance:USDT&#125;&#125;</code> – free balance of an asset</li>
            <li>
              <code>&#123;&#123;stake&#125;&#125;</code>
              – maximum per buy order in USDT (ORDER_STAKE)
            </li>
            <li>
              <code>&#123;&#123;activity:10&#125;&#125;</code>
              – latest notes from the Activity panel, newest first (1–100)
            </li>
            <li>
              <code>&#123;&#123;event_log:10&#125;&#125;</code>
              – latest events, newest first (1–100): rule triggers, order updates, rule edits, agent
              actions
            </li>
          </ul>
        </div>
        <div class="flex justify-end mt-2">
          <button
            type="submit"
            class="px-4 py-2 text-sm font-medium rounded btn-brand transition-colors disabled:opacity-50"
            :disabled="saving || prompt.trim() === settings.prompt"
          >
            Save
          </button>
        </div>
      </form>

      <AgentToken />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '../api/api';
import Toggle from '../components/Toggle.vue';
import AgentNotes from './AgentNotes.vue';
import AgentToken from './AgentToken.vue';
import type { AgentRunLog, AgentSettings, UpdateAgentSettingsPayload } from './agent.types';
import { formatTime } from './format-time';

const settings = ref<AgentSettings | null>(null);
const runLogs = ref<AgentRunLog[]>([]);
const prompt = ref('');
const cron = ref('');
const runAt = ref('');
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const toggleKey = ref(0);
const notes = ref<InstanceType<typeof AgentNotes> | null>(null);

/** A due time stays in the past until the host script picks it up. */
function due(at: number | null): string {
  if (!at) return '—';
  if (!settings.value?.enabled) return `${formatTime(at)} (off)`;
  return at <= Date.now() ? `${formatTime(at)} (waiting for runner)` : formatTime(at);
}

async function refresh() {
  loading.value = true;
  error.value = '';
  try {
    const [next, logs] = await Promise.all([
      api.agent.settings(),
      api.agent.runLogs(),
      notes.value?.fetchNotes(),
    ]);
    // Keep what is being typed; follow the server otherwise (the agent may change the cron)
    if (prompt.value === (settings.value?.prompt ?? '')) prompt.value = next.prompt;
    if (cron.value === (settings.value?.cron ?? '')) cron.value = next.cron ?? '';
    settings.value = next;
    runLogs.value = logs;
  } catch (e) {
    error.value = (e as Error).message || 'Failed to load the agent';
  } finally {
    loading.value = false;
  }
}

async function save(patch: UpdateAgentSettingsPayload) {
  saving.value = true;
  error.value = '';
  try {
    settings.value = await api.agent.updateSettings(patch);
    if ('prompt' in patch) prompt.value = settings.value.prompt;
    if ('cron' in patch) cron.value = settings.value.cron ?? '';
    if ('runAt' in patch) runAt.value = '';
  } catch (e) {
    error.value = (e as Error).message || 'Failed to save';
  } finally {
    saving.value = false;
  }
}

async function toggle(enabled: boolean) {
  await save({ enabled });
  // A refused change leaves the checkbox flipped: render it again from the state
  toggleKey.value++;
}

onMounted(refresh);
</script>
