#!/bin/bash
# Starts the agent container when the backend says a run is due.
# Call it every minute from cron on the host; setup: doc/ai-manager.md
set -uo pipefail
cd "$(dirname "$0")" || exit 1

# A run still in progress holds the lock, so runs never overlap
exec 9> .run-agent.lock
flock -n 9 || exit 0

# Not sourced: this is a docker --env-file, its values are not shell-quoted
env_value() { sed -n "s/^$1=//p" .env | tail -n 1; }
url=$(env_value CRYPTO_TRACKER_URL)
token=$(env_value CRYPTO_TRACKER_TOKEN)
image=$(env_value AGENT_IMAGE)
[[ -n $url && -n $token && -n $image ]] || {
  echo "run-agent: set CRYPTO_TRACKER_URL, CRYPTO_TRACKER_TOKEN and AGENT_IMAGE in .env" >&2
  exit 1
}

# The token goes through --config to stay out of the process list
post() {
  curl -sS --max-time 30 -X POST \
    --config <(printf 'header = "Authorization: Bearer %s"\n' "$token") \
    "$@"
}
api() { post -o /dev/null -w '%{http_code}' "$@"; }

code=$(api "$url/api/agent/runs/claim")
[[ $code == 204 ]] && exit 0
[[ $code == 200 ]] || { echo "run-agent: claim answered HTTP $code" >&2; exit 1; }

# Only after the claim: that is what sets triggeredBy and {{lastRun}}
prompt=$(post --fail -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_prompt"}}' "$url/mcp" |
  jq -er '.result | select(.isError | not) | .content[0].text | fromjson
    | "This is what get_prompt on the crypto-tracker MCP server returned; do not call it again. Follow these instructions.\n\n"
      + .prompt
      + (if .triggeredBy then "\n\ntriggeredBy: " + (.triggeredBy | tojson) else "" end)') || {
  echo "run-agent: could not load the prompt, leaving it to the agent" >&2
  prompt="Call get_prompt on the crypto-tracker MCP server and follow the instructions it returns."
}

# The prompt goes through stdin: it can be too long for an argument, and it may hold balances
output=$(timeout -k 1m 30m docker run --rm -i --init --pull=always --env-file .env \
  -v "$PWD/crypto.config.toml:/home/codex/.codex/crypto.config.toml:ro" "$image" \
  codex exec --skip-git-repo-check --profile crypto - \
  <<< "$prompt" 2>&1 9>&-)
status=$?
# Success is reported too, so the backend knows the run is over; its output is not needed
((status == 0)) && output=

# iconv drops the character that tail may have cut in half
code=$(tail -c 20000 <<< "$output" | iconv -c -f UTF-8 -t UTF-8 |
  api --data "exitCode=$status" --data-urlencode output@- "$url/api/agent/runs/log")
[[ $code == 204 ]] || {
  echo "run-agent: run ended with $status and the report was not accepted (HTTP $code)" >&2
  printf '%s\n' "$output" >&2
}
exit "$status"
