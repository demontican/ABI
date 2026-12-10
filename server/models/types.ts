import type { z } from "zod";

/**
 * Provider-neutral model abstraction. The canonical message format follows the
 * content-block shape (text / tool_use / tool_result / opaque provider blocks such as
 * thinking, which must be passed back unchanged). Adapters translate as needed.
 */
export type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean }
  | { type: string; [k: string]: unknown };

export interface ChatMessage {
  role: "user" | "assistant";
  content: string | Block[];
}

export interface ToolSpec {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface GenerateRequest {
  model: string;
  system: string;
  messages: ChatMessage[];
  tools?: ToolSpec[];
  maxTokens?: number;
  effort?: Effort;
  signal?: AbortSignal;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface GenerateResponse {
  content: Block[];
  stopReason: "end_turn" | "tool_use" | "max_tokens" | "refusal" | "pause_turn" | "stop_sequence" | string;
  usage: Usage;
  model: string;
}

export interface ModelCapabilities {
  tools: boolean;
  structuredOutput: boolean;
  contextTokens: number;
  /** USD per 1M tokens */
  inputPrice: number;
  outputPrice: number;
  local: boolean;
}

export interface ModelAdapter {
  readonly provider: string;
  capabilities(model: string): ModelCapabilities;
  /** Cheap credential/config check; never throws. */
  status(): Promise<{ ok: boolean; detail: string }>;
  generate(req: GenerateRequest): Promise<GenerateResponse>;
  structured<S extends z.ZodType>(req: { model: string; system: string; prompt: string; schema: S; signal?: AbortSignal; maxTokens?: number }): Promise<{ value: z.infer<S>; usage: Usage; model: string }>;
}

export class ModelUnavailableError extends Error {}
