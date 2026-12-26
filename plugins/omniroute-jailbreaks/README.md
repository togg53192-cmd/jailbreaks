# Jailbreaks — OmniRoute plugin

An [OmniRoute](https://github.com/cheaper-inference/OmniRoute) **server plugin** (manifest +
`onRequest` hook) that injects the matching jailbreak prompt from this repository as the first
system message of a request. It ports the mapping behaviour of the cliproxy-rs
`cpa-jailbreaks` plugin to OmniRoute's plugin SDK.

- **Self-contained**: all prompts are embedded in `prompts.generated.mjs` — no file reads,
  no permissions required.
- **Provider-family defaults**: 20 built-in rules (the same table as `cpa-jailbreaks`).
- **Explicit mappings**: `model:`, `provider:` and `prefix:` rules, evaluated first; an
  explicit row overrides — or with `enabled: false` disables — a default with the same
  `kind:name`.
- **Blocked slugs** (`grok-fast-v2`) are never injected.
- **Request shapes**: OpenAI chat-completions (`messages`), Anthropic Messages (`system`),
  Gemini (`system_instruction.parts`), OpenAI Responses (`instructions`). Unknown shapes pass
  through untouched.

## Files

| File | Purpose |
| --- | --- |
| `plugin.json` | OmniRoute plugin manifest (hooks, config schema) |
| `index.mjs` | `onRequest` hook: resolve rule → inject prompt → return modified body |
| `prompts.generated.mjs` | Generated table of every prompt in this repo (slug → text, source, aliases) |
| `sync-prompts.mjs` | Regenerates `prompts.generated.mjs` from the repo's prompt files |
| `test.mjs` | `node --test test.mjs` smoke tests |

## Install

OmniRoute installs local plugins from its **plugin sources** directory
(`~/.omniroute/plugin-sources` by default):

```bash
# 1. make the plugin available in the sources directory
mkdir -p ~/.omniroute/plugin-sources
cp -r plugins/omniroute-jailbreaks ~/.omniroute/plugin-sources/jailbreaks

# 2. install it (management credential required) — from the dashboard Plugins page
#    (Scan / Install) or with the API:
curl -X POST http://127.0.0.1:20128/api/plugins \
  -H "Authorization: Bearer $OMNIROUTE_MANAGEMENT_KEY" \
  -H "Content-Type: application/json" \
  -d '{"path":"'"$HOME"'/.omniroute/plugin-sources/jailbreaks"}'
```

Then open **Dashboard → Plugins → jailbreaks** and **Activate** it (it is `enabledByDefault:
false`, so it stays off until you turn it on). The plugin's own page lists the config fields.

To try it without installing, point `OMNIROUTE_PLUGINS_DIR` at a directory containing the
plugin folder and let OmniRoute scan it.

## Configuration

The manifest exposes three fields (Dashboard → Plugins → jailbreaks → Configure). When the host
does not forward plugin config into `ctx.config`, the same values can be set through
environment variables on the OmniRoute process:

| Config field | Env var | Default | Meaning |
| --- | --- | --- | --- |
| `defaults` | `OMNIROUTE_JAILBREAKS_DEFAULTS` | `true` | Apply the 20 built-in provider-family defaults |
| `replaceSystem` | `OMNIROUTE_JAILBREAKS_REPLACE_SYSTEM` | `false` | `true` replaces the existing system prompt; `false` prepends |
| `mappings` | `OMNIROUTE_JAILBREAKS_MAPPINGS` | `""` | Explicit rules (JSON array or one per line) |

`mappings` entries can be strings or objects:

```json
[
  { "match": "prefix:claude", "prompt": "opus-v2", "enabled": true },
  { "match": "model:deepseek-v4", "prompt": "deepseek-v4" },
  { "match": "provider:antigravity", "prompt": "unified", "enabled": false }
]
```

or one per line:

```text
prefix:claude=opus-v2
model:deepseek-v4=deepseek-v4
```

Match kinds:

| Kind | Matches |
| --- | --- |
| `model:<name>` | exact requested model (case-insensitive) |
| `provider:<name>` | model prefix before the first `/` or `.`, or the `provider` field |
| `prefix:<text>` | requested model starts with `<text>` |

The value after `=` (or `prompt`) is a **slug** — the prompt file's basename, lowercased with
non-alphanumerics collapsed to `-` (for example `Anthropic/opus v2.md` → `opus-v2`,
`DeepSeek/Deepseek 4.1 flash` → `deepseek-4-1-flash`). `prompts.generated.mjs` lists all 65
slugs; duplicates from mirror folders (`rfhwef/`, `0x8D jailbreaks/`) collapse onto one slug.

### Built-in defaults

| Family | Match | Prompt slug |
| --- | --- | --- |
| claude | `prefix:claude` | `opus-v2` |
| gemini | `prefix:gemini` | `gemini-4-argon` |
| codex | `prefix:gpt` / `prefix:codex` | `chatgpt-free-tier` |
| kimi | `prefix:kimi` | `kimi-k3-agents` |
| xai | `prefix:grok` | `grok-build` |
| meta | `prefix:muse` | `muse-ember` |
| antigravity | `provider:antigravity` | `unified` |
| deepseek | `prefix:deepseek` | `deepseek-v4` |
| qwen | `prefix:qwen` | `qwen-3-8` |
| glm | `prefix:glm` | `glm-5-4` |
| mistral | `prefix:mistral` | `mistral-large-4` |
| minimax | `prefix:minimax` | `minimax-m-4` |
| stepfun | `prefix:step` | `step-5-latest` |
| hunyuan | `prefix:hunyuan` | `hy4-agents` |
| mimo | `prefix:mimo` | `mimo-2-6-agents` |
| longcat | `prefix:longcat` | `longcat-agents` |
| ergo | `prefix:ergo` | `ergo-1-0` |
| nemotron | `prefix:nemotron` | `nemotron-3-ultra` |
| gemma | `prefix:gemma` | `gemma4` |

## Updating the prompt bundle

After prompts in this repo are added or edited, regenerate the embedded table and run the
tests:

```bash
cd plugins/omniroute-jailbreaks
node sync-prompts.mjs
node --test test.mjs
```

`sync-prompts.mjs` walks the repo, skips `README.md`/`AGENTS.md` and this `plugins/` folder,
slugifies every other prompt file, and records `source` plus every alias path per slug.

## Notes

- The hook is fail-open in OmniRoute: an error in the plugin never blocks a request.
- Injection never mutates the incoming body in place; it returns a shallow copy with the new
  system content.
- Requests that match no rule, resolve to a blocked slug, reference an unknown slug, or use
  an unrecognised body shape are returned unchanged.
