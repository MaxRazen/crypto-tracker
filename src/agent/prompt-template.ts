const PLACEHOLDER = /{{([^{}]*)}}/g;
const KNOWN = /^(now|lastRun|stake|balance:[a-z0-9]+)$/i;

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
  },
): string {
  return prompt.replace(PLACEHOLDER, (text, raw: string) => {
    if (!KNOWN.test(raw.trim())) return text;
    const [name, asset] = raw.trim().toUpperCase().split(':');
    if (name === 'NOW') return values.now.toISOString();
    if (name === 'LASTRUN') {
      return values.lastRunAt
        ? new Date(values.lastRunAt).toISOString()
        : 'never';
    }
    if (name === 'STAKE') return String(values.stake);
    if (!values.balances) return 'unavailable';
    return String(values.balances.find((b) => b.asset === asset)?.free ?? 0);
  });
}
