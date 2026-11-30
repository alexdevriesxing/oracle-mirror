/**
 * Daily Workers AI spend limit.
 *
 * Anyone can call this site's AI routes, and Cloudflare has no spending cap for
 * Workers AI: past 10,000 free neurons a day (shared by the whole account) every
 * call is billed. So each call reserves its estimated cost from one shared daily
 * counter first, and is refused once the day's allowance is used. A refused call
 * throws, and every AI route already answers a failed call with a written
 * fallback reading, so the site keeps working.
 *
 * The counter is a Durable Object so the limit holds across all locations at
 * once (KV is eventually consistent and would let bursts through). Anything that
 * stops the counter from answering refuses the call: no counter, no AI.
 */

/** Leaves room in the free 10,000 for the account's other AI jobs. "0" switches AI off. */
export const DEFAULT_DAILY_NEURON_BUDGET = 7_000;

// Published prices: https://developers.cloudflare.com/workers-ai/platform/pricing/
const LLAMA_70B_INPUT_NEURONS_PER_TOKEN = 26_668 / 1_000_000;
const LLAMA_70B_OUTPUT_NEURONS_PER_TOKEN = 204_805 / 1_000_000;
const MODEL_DEFAULT_MAX_TOKENS = 256;
/** Covers the chat template's own tokens. */
const TEMPLATE_TOKENS = 50;
const FLUX_SCHNELL_TILES = 4; // default 1024x1024 output
const FLUX_SCHNELL_NEURONS_PER_TILE = 4.8;
const FLUX_SCHNELL_NEURONS_PER_STEP = 9.6;
const FLUX_SCHNELL_DEFAULT_STEPS = 4;
/** A model without a price here is charged high until someone adds it. */
const UNKNOWN_MODEL_NEURONS = 1_000;

const TEXT_MODELS = new Set(["@cf/meta/llama-3.3-70b-instruct-fp8-fast"]);
const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";

interface CounterStorage {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<unknown>;
}

interface CounterNamespace {
  idFromName(name: string): unknown;
  get(id: any): { fetch(url: string, init: RequestInit): Promise<Response> };
}

export interface AiBudgetEnv {
  AI: { run(...args: any[]): Promise<any> };
  AI_BUDGET?: CounterNamespace;
  AI_DAILY_NEURON_BUDGET?: string;
}

interface DayUsage {
  day: string;
  used: number;
}

interface CounterRequest {
  day: string;
  neurons: number;
  limit: number;
}

/** Holds one day's total only, so its storage never grows. */
export class AiBudget {
  private readonly storage: CounterStorage;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(state: { storage: CounterStorage }) {
    this.storage = state.storage;
  }

  async fetch(request: Request): Promise<Response> {
    const wanted = (await request.json()) as CounterRequest;
    // One read-modify-write at a time, so simultaneous callers cannot both take the last slot.
    const result = this.queue.then(() => this.apply(wanted));
    this.queue = result.catch(() => undefined);
    return Response.json(await result);
  }

  private async apply({ day, neurons, limit }: CounterRequest): Promise<{ allowed: boolean; used: number }> {
    const stored = (await this.storage.get("usage")) as DayUsage | undefined;
    // The stored day never moves backwards: a late request stamped yesterday must not reset today.
    if (stored && day < stored.day) return { allowed: false, used: stored.used };
    const used = stored?.day === day ? stored.used : 0;
    if (used + neurons > limit) return { allowed: false, used };
    const next = used + neurons;
    await this.storage.put("usage", { day, used: next });
    return { allowed: true, used: next };
  }
}

/** The most a call can cost, in neurons, rounded up. */
export function estimateNeurons(model: string, input: unknown): number {
  const options = (input ?? {}) as { max_tokens?: number; num_steps?: number; steps?: number };
  if (model === IMAGE_MODEL) {
    const steps = Number(options.num_steps ?? options.steps) || FLUX_SCHNELL_DEFAULT_STEPS;
    return Math.ceil(FLUX_SCHNELL_TILES * FLUX_SCHNELL_NEURONS_PER_TILE + steps * FLUX_SCHNELL_NEURONS_PER_STEP);
  }
  if (!TEXT_MODELS.has(model)) return UNKNOWN_MODEL_NEURONS;
  // A byte-level tokenizer needs at most one token per byte, whatever the script or content.
  const inputTokens = new TextEncoder().encode(JSON.stringify(input ?? "")).length + TEMPLATE_TOKENS;
  const outputTokens = Number(options.max_tokens) || MODEL_DEFAULT_MAX_TOKENS;
  return Math.ceil(inputTokens * LLAMA_70B_INPUT_NEURONS_PER_TOKEN + outputTokens * LLAMA_70B_OUTPUT_NEURONS_PER_TOKEN);
}

function dailyLimit(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_DAILY_NEURON_BUDGET;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_DAILY_NEURON_BUDGET;
}

async function reserve(env: AiBudgetEnv, request: CounterRequest): Promise<boolean> {
  if (!env.AI_BUDGET) {
    console.error("[ai-budget] AI_BUDGET binding is missing; refusing AI calls.");
    return false;
  }
  try {
    const counter = env.AI_BUDGET.get(env.AI_BUDGET.idFromName("daily"));
    const response = await counter.fetch("https://ai-budget/usage", { method: "POST", body: JSON.stringify(request) });
    return ((await response.json()) as { allowed?: boolean }).allowed === true;
  } catch (error) {
    console.error("[ai-budget] Counter unavailable:", error instanceof Error ? error.message : String(error));
    return false;
  }
}

/** An `AI` binding that behaves like the original until today's allowance is used. */
export function guardAi(env: AiBudgetEnv, clock: () => number = Date.now): AiBudgetEnv["AI"] {
  return {
    async run(model: string, input: unknown, ...rest: unknown[]) {
      const day = new Date(clock()).toISOString().slice(0, 10);
      const limit = dailyLimit(env.AI_DAILY_NEURON_BUDGET);
      const neurons = estimateNeurons(model, input);
      if (!(await reserve(env, { day, neurons, limit }))) {
        throw new Error("The daily AI allowance has been reached or cannot be checked.");
      }
      // The reservation stands even if the call fails: nothing proves a failed call is not billed.
      return env.AI.run(model, input, ...rest);
    },
  };
}
