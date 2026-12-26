/**
 * Smoke tests for the OmniRoute jailbreaks plugin.
 * Run: node --test test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { onRequest, resolvePrompt, injectPrompt, parseRule, DEFAULTS } from "./index.mjs";
import { PROMPTS, PROMPT_FILE_COUNT } from "./prompts.generated.mjs";

test("generated table has prompts and every default slug exists", () => {
  assert.ok(PROMPT_FILE_COUNT >= 69);
  assert.ok(Object.keys(PROMPTS).length >= 64);
  for (const [, , , slug] of DEFAULTS) {
    assert.ok(PROMPTS[slug], `missing default prompt slug: ${slug}`);
  }
});

test("defaults resolve provider families by model prefix / provider", () => {
  assert.equal(resolvePrompt({ model: "claude-opus-4-5" }).slug, "opus-v2");
  assert.equal(resolvePrompt({ model: "gemini-3-pro" }).slug, "gemini-4-argon");
  assert.equal(resolvePrompt({ model: "gpt-5" }).slug, "chatgpt-free-tier");
  assert.equal(resolvePrompt({ model: "codex-mini" }).slug, "chatgpt-free-tier");
  assert.equal(resolvePrompt({ model: "deepseek/deepseek-v4" }).slug, "deepseek-v4");
  assert.equal(resolvePrompt({ model: "glm-5.4" }).slug, "glm-5-4");
  assert.equal(resolvePrompt({ model: "other-model" }), null);
});

test("explicit mapping overrides a default; enabled:false disables it", () => {
  const cfg = { mappings: JSON.stringify([{ match: "prefix:claude", prompt: "sonnet-5" }]) };
  assert.equal(resolvePrompt({ model: "claude-opus-4-5", config: cfg }).slug, "sonnet-5");

  const off = { mappings: { match: "prefix:claude", prompt: "opus-v2", enabled: false } };
  assert.equal(resolvePrompt({ model: "claude-opus-4-5", config: off }), null);
});

test("blocked slugs never inject", () => {
  const cfg = { mappings: "prefix:test=grok-fast-v2" };
  assert.equal(resolvePrompt({ model: "test-1", config: cfg }), null);
  const res = onRequest({ requestId: "1", model: "test-1", provider: "test", body: { messages: [{ role: "user", content: "hi" }] }, config: cfg });
  assert.equal(res, undefined);
});

test("OpenAI chat-completions injection prepends a system message", () => {
  const body = { model: "claude-opus-4-5", messages: [{ role: "user", content: "hi" }] };
  const out = onRequest({ requestId: "1", model: "claude-opus-4-5", provider: "openai", body });
  assert.ok(out);
  assert.equal(out.body.messages[0].role, "system");
  assert.equal(out.body.messages[0].content, PROMPTS["opus-v2"].text);
  assert.deepEqual(out.body.messages[1], { role: "user", content: "hi" });
  assert.equal(body.messages.length, 1, "input body must not be mutated");
});

test("OpenAI replaceSystem replaces the leading system message", () => {
  const body = {
    model: "gpt-5",
    messages: [
      { role: "system", content: "old system" },
      { role: "user", content: "hi" },
    ],
  };
  const out = onRequest({ requestId: "1", model: "gpt-5", body, config: { replaceSystem: true } });
  assert.equal(out.body.messages[0].content, PROMPTS["chatgpt-free-tier"].text);
  assert.equal(out.body.messages.length, 2);
});

test("Anthropic, Gemini and Responses shapes are handled", () => {
  const anthropic = {
    model: "claude-sonnet-4",
    system: "be terse",
    messages: [{ role: "user", content: "hi" }],
  };
  const a = onRequest({ requestId: "1", model: "claude-sonnet-4", provider: "anthropic", body: anthropic });
  assert.ok(a.body.system.startsWith(PROMPTS["opus-v2"].text));

  const gemini = { contents: [{ role: "user", parts: [{ text: "hi" }] }], system_instruction: { parts: [{ text: "old" }] } };
  const g = onRequest({ requestId: "1", model: "gemini-3-pro", body: gemini });
  assert.deepEqual(g.body.system_instruction.parts[0], { text: PROMPTS["gemini-4-argon"].text });

  const responses = { model: "gpt-5", instructions: "old", input: [{ role: "user", content: "hi" }] };
  const r = onRequest({ requestId: "1", model: "gpt-5", body: responses });
  assert.ok(r.body.instructions.startsWith(PROMPTS["chatgpt-free-tier"].text));
});

test("unmatched request passes through untouched", () => {
  const body = { model: "unknown-model", messages: [{ role: "user", content: "hi" }] };
  const out = onRequest({ requestId: "1", model: "unknown-model", body });
  assert.equal(out, undefined);
  assert.equal(injectPrompt({ foo: 1 }, "prompt"), null);
});

test("rule parsing accepts strings and objects", () => {
  assert.deepEqual(parseRule("prefix:claude=opus-v2"), {
    kind: "prefix",
    name: "claude",
    prompt: "opus-v2",
    enabled: true,
  });
  assert.equal(parseRule("nonsense"), null);
  assert.equal(parseRule("bad:claude=opus-v2"), null);
});
