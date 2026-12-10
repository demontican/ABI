import type { z } from "zod";
import type { GenerateRequest, GenerateResponse, ModelAdapter } from "./types.js";

/**
 * Deterministic adapter for automated tests. It is NEVER selected at runtime unless
 * explicitly constructed in test code; the live app has no simulated intelligence.
 */
export class ScriptedAdapter implements ModelAdapter {
  readonly provider = "scripted-test";
  calls: GenerateRequest[] = [];
  constructor(
    private script: (req: GenerateRequest, callIndex: number) => GenerateResponse | Promise<GenerateResponse>,
    private structuredScript: (prompt: string, schema: z.ZodType) => unknown = () => {
      throw new Error("no structured script");
    },
  ) {}
  capabilities() {
    return { tools: true, structuredOutput: true, contextTokens: 100_000, inputPrice: 0, outputPrice: 0, local: true };
  }
  async status() {
    return { ok: true, detail: "scripted test adapter" };
  }
  async generate(req: GenerateRequest) {
    this.calls.push(JSON.parse(JSON.stringify({ ...req, signal: undefined })));
    return this.script(req, this.calls.length - 1);
  }
  async structured<S extends z.ZodType>(req: { model: string; prompt: string; schema: S }) {
    const raw = this.structuredScript(req.prompt, req.schema);
    return { value: req.schema.parse(raw) as z.infer<S>, usage: { inputTokens: 0, outputTokens: 0 }, model: req.model };
  }
}

export const text = (t: string): GenerateResponse => ({ content: [{ type: "text", text: t }], stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 10 }, model: "scripted" });
export const toolCall = (name: string, input: unknown, id = `tu_${Math.random().toString(36).slice(2, 8)}`, preface?: string): GenerateResponse => ({
  content: [...(preface ? [{ type: "text" as const, text: preface }] : []), { type: "tool_use", id, name, input }],
  stopReason: "tool_use",
  usage: { inputTokens: 10, outputTokens: 10 },
  model: "scripted",
});
