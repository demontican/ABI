import Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs";
import path from "node:path";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import type { GenerateRequest, GenerateResponse, ModelAdapter, ModelCapabilities, Usage } from "./types.js";
import { ModelUnavailableError } from "./types.js";

/** First-party prices, USD per 1M tokens (verify against current pricing before relying on cost figures). */
const PRICES: Record<string, [number, number]> = {
  "claude-fable-5-2": [8, 40],
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};

/**
 * Claude adapter using the official Anthropic TypeScript SDK (Messages API).
 * Credentials are resolved by the SDK from the server environment
 * (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile) and never
 * reach the frontend.
 */
export class AnthropicAdapter implements ModelAdapter {
  readonly provider = "anthropic";
  private client: Anthropic | null = null;
  private initError: string | null = null;

  constructor(private opts: { serverFallbacks: boolean }) {
    try {
      this.client = new Anthropic({ maxRetries: 2, timeout: 10 * 60 * 1000 });
    } catch (e) {
      this.initError = (e as Error).message;
    }
  }

  capabilities(model: string): ModelCapabilities {
    const [i, o] = PRICES[model] ?? [4, 20];
    return { tools: true, structuredOutput: true, contextTokens: 1_000_000, inputPrice: i, outputPrice: o, local: false };
  }

  async status() {
    if (!this.client) return { ok: false, detail: `Anthropic client not configured: ${this.initError ?? "unknown"}. Run \`ant auth login\` or set ANTHROPIC_API_KEY.` };
    const env = process.env;
    const home = env.HOME ?? env.USERPROFILE ?? "";
    const profile = env.ANTHROPIC_PROFILE || fs.existsSync(path.join(env.XDG_CONFIG_HOME ?? path.join(home, ".config"), "anthropic"));
    if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || profile || env.ANTHROPIC_FEDERATION_RULE_ID)
      return { ok: true, detail: "Claude credentials detected (resolved by the Anthropic SDK)" };
    return { ok: false, detail: "No Claude credentials detected. Run `ant auth login` or set ANTHROPIC_API_KEY in .env, then restart ABI." };
  }

  private requireClient(): Anthropic {
    if (!this.client) throw new ModelUnavailableError(`Claude is not configured: ${this.initError}. Run \`ant auth login\` or set ANTHROPIC_API_KEY, then restart ABI.`);
    return this.client;
  }

  async generate(req: GenerateRequest): Promise<GenerateResponse> {
    const client = this.requireClient();
    const params = {
      model: req.model,
      max_tokens: req.maxTokens ?? 16000,
      system: req.system,
      messages: req.messages as Anthropic.Beta.Messages.BetaMessageParam[],
      ...(req.tools?.length ? { tools: req.tools as Anthropic.Beta.Messages.BetaTool[] } : {}),
      ...(req.effort ? { output_config: { effort: req.effort } } : {}),
    };
    try {
      const msg = this.opts.serverFallbacks
        ? await client.beta.messages.create(
            { ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming,
            { signal: req.signal },
          )
        : await client.beta.messages.create(params as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming, { signal: req.signal });
      return {
        content: msg.content as unknown as GenerateResponse["content"],
        stopReason: msg.stop_reason ?? "end_turn",
        usage: { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens },
        model: msg.model,
      };
    } catch (e) {
      throw this.mapError(e);
    }
  }

  async structured<S extends z.ZodType>(req: { model: string; system: string; prompt: string; schema: S; signal?: AbortSignal; maxTokens?: number }) {
    const client = this.requireClient();
    try {
      const msg = await client.messages.parse(
        {
          model: req.model,
          max_tokens: req.maxTokens ?? 4000,
          system: req.system,
          messages: [{ role: "user", content: req.prompt }],
          output_config: { format: zodOutputFormat(req.schema as never), effort: "low" },
        },
        { signal: req.signal },
      );
      if (msg.stop_reason === "refusal") throw new Error("model refused the request");
      if (msg.parsed_output == null) throw new Error("structured output could not be parsed");
      const usage: Usage = { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens };
      return { value: msg.parsed_output as z.infer<S>, usage, model: msg.model };
    } catch (e) {
      throw this.mapError(e);
    }
  }

  private mapError(e: unknown): Error {
    if (e instanceof Anthropic.AuthenticationError) return new ModelUnavailableError("Claude authentication failed. Run `ant auth login` or set a valid ANTHROPIC_API_KEY.");
    if (e instanceof Anthropic.PermissionDeniedError) return new ModelUnavailableError(`Claude permission denied: ${e.message}`);
    if (e instanceof Anthropic.RateLimitError) return new Error("Claude rate limit reached; try again shortly.");
    if (e instanceof Anthropic.APIError) return new Error(`Claude API error ${e.status ?? ""}: ${e.message}`);
    return e instanceof Error ? e : new Error(String(e));
  }
}
