import test from "node:test";
import assert from "node:assert/strict";
import { AiBudget, DEFAULT_DAILY_NEURON_BUDGET, estimateNeurons, guardAi } from "../src/ai-budget.ts";
import worker from "../src/v2-index.ts";

const TEXT = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const IMAGE = "@cf/black-forest-labs/flux-1-schnell";

function fakeStorage() {
  const map = new Map<string, unknown>();
  return {
    get: async (key: string) => map.get(key),
    put: async (key: string, value: unknown) => void map.set(key, value),
  };
}

/** A namespace backed by the real counter class, so the guard and the counter are tested together. */
function fakeNamespace() {
  const counter = new AiBudget({ storage: fakeStorage() } as any);
  return {
    idFromName: (name: string) => name,
    get: () => ({ fetch: (url: string, init: RequestInit) => counter.fetch(new Request(url, init)) }),
  };
}

function fakeAI(behaviour: () => unknown = () => ({ response: "ok" })) {
  const calls: unknown[][] = [];
  return {
    calls,
    run: async (...args: unknown[]) => {
      calls.push(args);
      return behaviour();
    },
  };
}

const small = { messages: [{ role: "user", content: "hi" }] };
const cost = estimateNeurons(TEXT, small);
const at = (iso: string) => () => Date.parse(iso);

test("passes calls and options through while the day's allowance lasts", async () => {
  const ai = fakeAI();
  const guarded = guardAi({ AI: ai, AI_BUDGET: fakeNamespace() } as any);
  const result = await guarded.run(TEXT, small, { gateway: { id: "default" } });
  assert.deepEqual(result, { response: "ok" });
  assert.deepEqual(ai.calls[0], [TEXT, small, { gateway: { id: "default" } }]);
  await guarded.run(TEXT, small);
  assert.equal(ai.calls[1].length, 2, "no options argument is invented");
});

test("refuses without calling the model once the allowance is used", async () => {
  const ai = fakeAI();
  const env = { AI: ai, AI_BUDGET: fakeNamespace(), AI_DAILY_NEURON_BUDGET: String(cost * 2) } as any;
  await guardAi(env).run(TEXT, small);
  await guardAi(env).run(TEXT, small);
  await assert.rejects(() => guardAi(env).run(TEXT, small), /daily AI allowance/i);
  assert.equal(ai.calls.length, 2);
});

test("holds the limit when many calls arrive at once", async () => {
  const ai = fakeAI();
  const env = { AI: ai, AI_BUDGET: fakeNamespace(), AI_DAILY_NEURON_BUDGET: String(cost * 3) } as any;
  const results = await Promise.allSettled(Array.from({ length: 20 }, () => guardAi(env).run(TEXT, small)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 3);
  assert.equal(ai.calls.length, 3);
});

test("the allowance starts again on the next UTC day", async () => {
  const ai = fakeAI();
  const env = { AI: ai, AI_BUDGET: fakeNamespace(), AI_DAILY_NEURON_BUDGET: String(cost) } as any;
  await guardAi(env, at("2026-11-30T23:59:00Z")).run(TEXT, small);
  await assert.rejects(() => guardAi(env, at("2026-11-30T23:59:30Z")).run(TEXT, small));
  await guardAi(env, at("2026-12-01T00:00:10Z")).run(TEXT, small);
  assert.equal(ai.calls.length, 2);
});

test("a late request from yesterday cannot reset today's count", async () => {
  const ai = fakeAI();
  const env = { AI: ai, AI_BUDGET: fakeNamespace(), AI_DAILY_NEURON_BUDGET: String(cost) } as any;
  const yesterday = guardAi(env, at("2026-11-30T23:59:59Z"));
  const today = guardAi(env, at("2026-12-01T00:00:01Z"));
  await today.run(TEXT, small);
  for (let i = 0; i < 20; i++) {
    await assert.rejects(() => yesterday.run(TEXT, small));
    await assert.rejects(() => today.run(TEXT, small));
  }
  assert.equal(ai.calls.length, 1);
});

test("a failed call still counts, because there is no proof it was not billed", async () => {
  const ai = fakeAI(() => {
    throw new Error("timed out");
  });
  const env = { AI: ai, AI_BUDGET: fakeNamespace(), AI_DAILY_NEURON_BUDGET: String(cost) } as any;
  await assert.rejects(() => guardAi(env).run(TEXT, small), /timed out/);
  await assert.rejects(() => guardAi(env).run(TEXT, small), /daily AI allowance/i);
  assert.equal(ai.calls.length, 1);
});

test("fails closed when the counter is missing or broken", async () => {
  const broken = {
    idFromName: () => "x",
    get: () => ({ fetch: async () => { throw new Error("durable object unavailable"); } }),
  };
  for (const binding of [undefined, broken]) {
    const ai = fakeAI();
    await assert.rejects(() => guardAi({ AI: ai, AI_BUDGET: binding } as any).run(TEXT, small));
    assert.equal(ai.calls.length, 0);
  }
});

test("a budget of 0 switches AI off; a missing or invalid value uses the default", async () => {
  const off = fakeAI();
  await assert.rejects(() => guardAi({ AI: off, AI_BUDGET: fakeNamespace(), AI_DAILY_NEURON_BUDGET: "0" } as any).run(TEXT, small));
  assert.equal(off.calls.length, 0);
  for (const raw of [undefined, "", "lots", "-5"]) {
    const ai = fakeAI();
    await guardAi({ AI: ai, AI_BUDGET: fakeNamespace(), AI_DAILY_NEURON_BUDGET: raw } as any).run(TEXT, small);
    assert.equal(ai.calls.length, 1, `value ${String(raw)}`);
  }
  assert.ok(DEFAULT_DAILY_NEURON_BUDGET < 10_000, "default stays inside the free daily allowance");
});

test("estimates never run below Cloudflare's published prices", () => {
  assert.ok(estimateNeurons(IMAGE, { prompt: "x" }) >= 4 * 4.8 + 4 * 9.6);
  assert.ok(estimateNeurons(IMAGE, { prompt: "x", num_steps: 8 }) >= 4 * 4.8 + 8 * 9.6);
  // 256 output tokens is the model's default when max_tokens is not given.
  assert.ok(estimateNeurons(TEXT, small) >= (256 * 204805) / 1e6);
  assert.ok(estimateNeurons(TEXT, { ...small, max_tokens: 1000 }) >= (1000 * 204805) / 1e6);
  const long = { prompt: "a".repeat(40_000) };
  assert.ok(estimateNeurons(TEXT, long) >= (10_000 * 26668) / 1e6, "long visitor input costs more");
  assert.ok(estimateNeurons("@cf/some/new-model", small) >= 1000, "unknown models are priced high");
});

test("text in any script is never underestimated", () => {
  // A byte-level tokenizer can need one token per byte, and no more.
  for (const text of ["龘".repeat(8_000), "🔮".repeat(4_000), "qxz9#".repeat(3_000)]) {
    const bytes = new TextEncoder().encode(text).length;
    assert.ok(estimateNeurons(TEXT, { prompt: text }) >= (bytes * 26668) / 1e6, text.slice(0, 5));
  }
});

const AI_ROUTES: Array<[string, unknown]> = [
  ["/api/chat", { messages: [{ role: "user", content: "hello" }] }],
  ["/api/dream", { messages: [{ role: "user", content: "I dreamed about water" }] }],
  ["/api/reading", { query: "What does this week hold?" }],
  ["/api/western-zodiac", { sign: "aries" }],
  ["/api/chinese-zodiac", { year: 1990 }],
  ["/api/tarot", { question: "What should I notice?", cards: ["The Fool", "The Star", "The Sun"] }],
  ["/api/love", { question: "How can I be more open?" }],
  ["/api/love-match", { type: "name", seekerName: "A", partnerName: "B", seekerValue: "x", partnerValue: "y" }],
  ["/api/magic8", { question: "Should I rest today?" }],
  ["/api/numerology", { birthday: "1990-01-01" }],
  ["/api/daily-fortune", { sign: "aries" }],
  ["/api/birthchart", { birthday: "1990-01-01", birthtime: "12:00", sign: "aries", placements: { sun: "aries", moon: "leo" } }],
  ["/api/palmistry", { handShape: "earth", lines: { heart: "long", head: "straight", life: "deep" } }],
  ["/api/iching", { question: "What now?", hexagramTitle: "The Creative", hexagramLines: [1, 1, 1, 1, 1, 1] }],
  ["/api/soulmate-vision", { energy: "calm", element: "water", age: 30, idealDate: "a walk" }],
  ["/api/council", { question: "What should I reflect on before changing jobs this year?" }],
];

async function callRoute(path: string, body: unknown, budget: string) {
  const ai = fakeAI(() => ({ response: "a reading", image: "aGk=" }));
  const env: any = { AI: ai, AI_BUDGET: fakeNamespace(), AI_DAILY_NEURON_BUDGET: budget, ASSETS: { fetch: async () => new Response("ok") } };
  const response = await worker.fetch(
    new Request(`https://oraclemirror.com${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": `test-${path}-${budget}` },
      body: JSON.stringify(body),
    }),
    env,
    { waitUntil: () => {}, passThroughOnException: () => {} } as any,
  );
  return { calls: ai.calls.length, status: response.status };
}

test("every public AI route goes through the limit", async () => {
  for (const [path, body] of AI_ROUTES) {
    // First prove the request really reaches the model, so the refusal below means something.
    const open = await callRoute(path, body, "1000000");
    assert.ok(open.calls >= 1, `${path} test request never reached the model (status ${open.status})`);
    const spent = await callRoute(path, body, "0");
    assert.equal(spent.calls, 0, `${path} reached the model despite a spent allowance`);
    assert.ok(spent.status < 500, `${path} should degrade gracefully, got ${spent.status}`);
  }
});

test("with allowance left, a public route still reaches the model", async () => {
  const ai = fakeAI(() => ({ response: "a real reading" }));
  const env: any = { AI: ai, AI_BUDGET: fakeNamespace(), ASSETS: { fetch: async () => new Response("ok") } };
  const response = await worker.fetch(
    new Request("https://oraclemirror.com/api/dream", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "I dreamed about water" }] }) }),
    env,
    { waitUntil: () => {}, passThroughOnException: () => {} } as any,
  );
  assert.equal(ai.calls.length, 1);
  assert.equal(((await response.json()) as { response: string }).response, "a real reading");
});
