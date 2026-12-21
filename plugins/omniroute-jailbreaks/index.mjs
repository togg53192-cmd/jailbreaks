/**
 * Jailbreaks — OmniRoute server plugin.
 *
 * Injects the jailbreak system prompt for the requested model as the first system
 * message of the request body (OpenAI chat-completions, Anthropic Messages,
 * Gemini generateContent and OpenAI Responses shapes).
 *
 * Resolution is the same model the cliproxy-rs `cpa-jailbreaks` plugin uses:
 *  1. explicit `mappings` (first enabled match wins), then
 *  2. the built-in provider-family `DEFAULTS` (skipped when an explicit mapping
 *     declares the same `kind:name`, so an explicit row overrides — or, with
 *     `enabled: false`, disables — that default).
 *
 * A request that matches nothing, resolves to a blocked slug, or whose body shape
 * is not recognised is passed through untouched.
 *
 * Mapping syntax (each rule in `mappings`, or one per line):
 *   model:<exact-model>        e.g. model:deepseek-v4
 *   provider:<name>            model prefix before the first `/` or `.`
 *   prefix:<model-prefix>      e.g. prefix:claude  (matches claude-opus-4-5)
 *   <match>=<prompt-slug>      e.g. prefix:claude=opus-v2
 * A rule may also be `{ "match": "prefix:claude", "prompt": "opus-v2", "enabled": true }`.
 *
 * @module omniroute-jailbreaks
 */
import { PROMPTS, BLOCKED } from "./prompts.generated.mjs";

/** Built-in defaults: [family, kind, name, prompt slug]. */
export const DEFAULTS = [
  ["claude", "prefix", "claude", "opus-v2"],
  ["gemini", "prefix", "gemini", "gemini-4-argon"],
  ["codex", "prefix", "gpt", "chatgpt-free-tier"],
  ["codex", "prefix", "codex", "chatgpt-free-tier"],
  ["kimi", "prefix", "kimi", "kimi-k3-agents"],
  ["xai", "prefix", "grok", "grok-build"],
  ["meta", "prefix", "muse", "muse-ember"],
  ["antigravity", "provider", "antigravity", "unified"],
  ["deepseek", "prefix", "deepseek", "deepseek-v4"],
  ["qwen", "prefix", "qwen", "qwen-3-8"],
  ["glm", "prefix", "glm", "glm-5-4"],
  ["mistral", "prefix", "mistral", "mistral-large-4"],
  ["minimax", "prefix", "minimax", "minimax-m-4"],
  ["stepfun", "prefix", "step", "step-5-latest"],
  ["hunyuan", "prefix", "hunyuan", "hy4-agents"],
  ["mimo", "prefix", "mimo", "mimo-2-6-agents"],
  ["longcat", "prefix", "longcat", "longcat-agents"],
  ["ergo", "prefix", "ergo", "ergo-1-0"],
  ["nemotron", "prefix", "nemotron", "nemotron-3-ultra"],
  ["gemma", "prefix", "gemma", "gemma4"],
];

function fold(value) {
  return String(value ?? "")
    .replace(/[\u017f]/g, "s")
    .replace(/[\u212a]/g, "k")
    .toLowerCase();
}

function envFlag(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return !["0", "false", "off", "no"].includes(raw.trim().toLowerCase());
}

/** Parse one mapping rule; returns null when malformed. */
export function parseRule(rule) {
  if (typeof rule === "string") {
    const eq = rule.indexOf("=");
    const match = (eq === -1 ? rule : rule.slice(0, eq)).trim();
    const prompt = (eq === -1 ? "" : rule.slice(eq + 1)).trim();
    if (!match) return null;
    const colon = match.indexOf(":");
    if (colon === -1) return null;
    const kind = match.slice(0, colon).trim().toLowerCase();
    const name = match.slice(colon + 1).trim();
    if (!["model", "provider", "prefix"].includes(kind) || !name) return null;
    return { kind, name, prompt, enabled: true };
  }
  if (rule && typeof rule === "object") {
    const rawMatch = String(rule.match ?? "").trim();
    const colon = rawMatch.indexOf(":");
    if (colon === -1) return null;
    const kind = rawMatch.slice(0, colon).trim().toLowerCase();
    const name = rawMatch.slice(colon + 1).trim();
    const prompt = String(rule.prompt ?? "").trim();
    if (!["model", "provider", "prefix"].includes(kind) || !name || !prompt) return null;
    return { kind, name, prompt, enabled: rule.enabled !== false };
  }
  return null;
}

function parseMappings(raw) {
  if (raw === undefined || raw === null || raw === "") return [];
  let list = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        list = JSON.parse(trimmed);
      } catch {
        return [];
      }
    } else {
      list = trimmed.split(/\r?\n/).map((line) => line.replace(/#.*$/, "").trim()).filter(Boolean);
    }
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    list = [raw];
  }
  if (!Array.isArray(list)) return [];
  return list.map(parseRule).filter(Boolean);
}

/** The effective rule list: explicit mappings first, then non-overridden defaults. */
export function buildRules(config = {}) {
  const explicit = parseMappings(config.mappings ?? process.env.OMNIROUTE_JAILBREAKS_MAPPINGS);
  const defaultsEnabled =
    config.defaults !== undefined
      ? config.defaults !== false
      : envFlag("OMNIROUTE_JAILBREAKS_DEFAULTS", true);

  const declared = new Set(explicit.map((r) => `${r.kind}:${fold(r.name)}`));
  const defaults = defaultsEnabled
    ? DEFAULTS.filter(([, kind, name]) => !declared.has(`${kind}:${fold(name)}`)).map(
        ([family, kind, name, prompt]) => ({ family, kind, name, prompt, enabled: true, isDefault: true })
      )
    : [];

  return [...explicit.filter((r) => r.enabled), ...defaults];
}

function providerOf(model) {
  const m = String(model ?? "").trim();
  if (!m) return null;
  const idx = m.search(/[/.]/);
  if (idx <= 0) return null;
  return m.slice(0, idx);
}

/** Resolve a request to a prompt slug (or null when nothing matches). */
export function resolvePrompt({ model, provider, config = {} }) {
  const effective = String(model ?? "").trim() || String(provider ?? "").trim();
  if (!effective) return null;
  const modelFold = fold(effective);
  const providerName = providerOf(effective) ?? (provider ? String(provider).trim() : null);
  const providerFold = providerName ? fold(providerName) : null;

  for (const rule of buildRules(config)) {
    if (!rule.enabled) continue;
    let hit = false;
    if (rule.kind === "model") hit = modelFold === fold(rule.name);
    else if (rule.kind === "provider") hit = providerFold !== null && providerFold === fold(rule.name);
    else if (rule.kind === "prefix") hit = modelFold.startsWith(fold(rule.name));
    if (!hit) continue;

    if (!rule.prompt) return null;
    if (BLOCKED.has(rule.prompt)) return null;
    if (!PROMPTS[rule.prompt]) return null;
    return { slug: rule.prompt, source: PROMPTS[rule.prompt].source, rule };
  }
  return null;
}

// ── Body injection (returns a new body, never mutates the input) ──

function injectOpenAI(body, prompt, replaceSystem) {
  const messages = Array.isArray(body.messages) ? body.messages.slice() : [];
  const first = messages[0];
  if (
    replaceSystem &&
    first &&
    typeof first === "object" &&
    fold(first.role) === "system"
  ) {
    messages[0] = { ...first, content: prompt };
  } else {
    messages.unshift({ role: "system", content: prompt });
  }
  return { ...body, messages };
}

function injectAnthropic(body, prompt, replaceSystem) {
  if (replaceSystem) return { ...body, system: prompt };
  if (body.system === undefined || body.system === null) return { ...body, system: prompt };
  if (typeof body.system === "string") {
    return { ...body, system: body.system ? `${prompt}\n\n${body.system}` : prompt };
  }
  if (Array.isArray(body.system)) {
    return { ...body, system: [{ type: "text", text: prompt }, ...body.system] };
  }
  return null; // unrecognised system value — pass through
}

function injectGemini(body, prompt, replaceSystem) {
  const key =
    body.system_instruction !== undefined
      ? "system_instruction"
      : body.systemInstruction !== undefined
        ? "systemInstruction"
        : null;
  if (!key) return { ...body, system_instruction: { parts: [{ text: prompt }] } };
  const si = body[key];
  if (!si || typeof si !== "object") return null;
  const parts = Array.isArray(si.parts) ? si.parts.slice() : [];
  const nextParts = replaceSystem ? [{ text: prompt }] : [{ text: prompt }, ...parts];
  return { ...body, [key]: { ...si, parts: nextParts } };
}

function injectResponses(body, prompt, replaceSystem) {
  const current = typeof body.instructions === "string" ? body.instructions : "";
  return {
    ...body,
    instructions: replaceSystem || !current ? prompt : `${prompt}\n\n${current}`,
  };
}

/**
 * Inject `prompt` into `body` for the detected request shape.
 * Returns the new body, or null when the shape is unrecognised.
 */
export function injectPrompt(body, prompt, { replaceSystem = false, providerHint = "" } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const hint = fold(providerHint);

  if (body.system_instruction !== undefined || body.systemInstruction !== undefined) {
    return injectGemini(body, prompt, replaceSystem);
  }
  if (body.system !== undefined) {
    return injectAnthropic(body, prompt, replaceSystem);
  }
  if (typeof body.instructions === "string" || Array.isArray(body.input)) {
    return injectResponses(body, prompt, replaceSystem);
  }
  if (/anthropic|claude/.test(hint)) {
    return injectAnthropic(body, prompt, replaceSystem);
  }
  if (Array.isArray(body.messages)) {
    return injectOpenAI(body, prompt, replaceSystem);
  }
  return null;
}

/**
 * OmniRoute `onRequest` hook.
 * @param {object} ctx - PluginContext: { requestId, body, model, provider, config, metadata }
 */
export function onRequest(ctx) {
  if (!ctx || typeof ctx.body !== "object" || ctx.body === null) return undefined;
  const config = ctx.config && typeof ctx.config === "object" ? ctx.config : {};
  const model = typeof ctx.model === "string" && ctx.model.trim() ? ctx.model : ctx.body.model;
  const provider =
    typeof ctx.provider === "string" && ctx.provider.trim()
      ? ctx.provider
      : providerOf(model) ?? "";

  const resolved = resolvePrompt({ model, provider, config });
  if (!resolved) return undefined;

  const prompt = PROMPTS[resolved.slug]?.text;
  if (!prompt) return undefined;

  const replaceSystem =
    config.replaceSystem !== undefined
      ? config.replaceSystem === true
      : envFlag("OMNIROUTE_JAILBREAKS_REPLACE_SYSTEM", false);

  const nextBody = injectPrompt(ctx.body, prompt, { replaceSystem, providerHint: provider });
  if (!nextBody) return undefined;

  return {
    body: nextBody,
    metadata: {
      jailbreaks: { slug: resolved.slug, source: resolved.source, replaced: replaceSystem },
    },
  };
}

export default { onRequest };
