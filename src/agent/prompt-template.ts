import { ActivityEntity } from '../activity/activity.entity';
import { AgentNoteEntity } from './entities/agent-note.entity';

/** The most entries {{activity:N}} and {{event_log:N}} can ask for; KNOWN enforces it */
export const MAX_ENTRIES = 100;

const PLACEHOLDER = /{{([^{}]*)}}/g;
const KNOWN =
  /^(now|lastRun|stake|balance:[a-z0-9]+|(activity|event_log):([1-9]\d?|100))$/i;

/** Placeholders in the prompt that renderPrompt would not fill in. */
export function unknownPlaceholders(prompt: string): string[] {
  return [...prompt.matchAll(PLACEHOLDER)]
    .filter(([, name]) => !KNOWN.test(name.trim()))
    .map(([text]) => text);
}

/** Handlebars-like {{name}} substitution, values only: no blocks or helpers. */
export function renderPrompt(
  prompt: string,
  values: {
    now: Date;
    /** Unix ms, null before the second run */
    lastRunAt: number | null;
    stake: number;
    /** null when the exchange did not answer */
    balances: { asset: string; free: number }[] | null;
    /** Newest first */
    notes: Pick<AgentNoteEntity, 'createdAt' | 'actor' | 'note'>[];
    /** Newest first */
    events: Pick<ActivityEntity, 'at' | 'kind' | 'actor' | 'ref' | 'data'>[];
  },
): string {
  return prompt.replace(PLACEHOLDER, (text, raw: string) => {
    if (!KNOWN.test(raw.trim())) return text;
    const [name, arg] = raw.trim().toUpperCase().split(':');
    if (name === 'NOW') return values.now.toISOString();
    if (name === 'LASTRUN') {
      return values.lastRunAt
        ? new Date(values.lastRunAt).toISOString()
        : 'never';
    }
    if (name === 'STAKE') return String(values.stake);
    if (name === 'ACTIVITY') {
      return block(
        'activity',
        values.notes
          .slice(0, Number(arg))
          .map((n) => `${iso(n.createdAt)} ${n.actor}: ${n.note}`),
      );
    }
    if (name === 'EVENT_LOG') {
      return block(
        'event_log',
        values.events.slice(0, Number(arg)).map((e) => {
          // Full rule and order dumps: get_activity has them when needed
          const data = { ...e.data, before: undefined, result: undefined };
          return `${iso(e.at)} ${e.kind} by ${e.actor ?? '-'} on ${e.ref ?? '-'} ${JSON.stringify(data)}`;
        }),
      );
    }
    if (!values.balances) return 'unavailable';
    return String(values.balances.find((b) => b.asset === arg)?.free ?? 0);
  });
}

const iso = (ms: number) => new Date(ms).toISOString();

const block = (tag: string, lines: string[]) =>
  `<${tag}>\n${lines.join('\n') || '(empty)'}\n</${tag}>`;
