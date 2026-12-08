import type { OpenAiToolDefinition } from "./tools";

export class ContextSizeExceededError extends Error {
  neededTokens: number | null;
  availableTokens: number | null;

  constructor(
    message: string,
    neededTokens: number | null,
    availableTokens: number | null
  ) {
    super(message);
    this.name = "ContextSizeExceededError";
    this.neededTokens = neededTokens;
    this.availableTokens = availableTokens;
  }
}

export interface ToolCallItem {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export type UserContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type StreamChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | UserContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCallItem[] }
  | { role: "tool"; tool_call_id: string; name?: string; content: string };

export interface StreamUpdate {
  content: string;
  reasoning: string;
  isThinking: boolean;
  toolCalls: ToolCallItem[];
  tokensPerSec: number | null;
  completionTokens: number | null;
  promptTokens: number | null;
}

export interface StreamChatParams {
  serverUrl: string;
  apiKey: string | null;
  messages: StreamChatMessage[];
  tools?: OpenAiToolDefinition[];
  enableThinking?: boolean;
  temperature: number;
  topP: number;
  signal: AbortSignal;
  onUpdate: (update: StreamUpdate) => void;
}

function splitInlineThinkTags(raw: string): {
  content: string;
  reasoning: string;
  inThink: boolean;
} {
  const openTag = "<think>";
  const closeTag = "</think>";

  let reasoning = "";
  let content = "";
  let i = 0;
  let inThink = false;

  while (i < raw.length) {
    if (!inThink) {
      const startIdx = raw.indexOf(openTag, i);
      if (startIdx === -1) {
        content += raw.slice(i);
        break;
      }
      content += raw.slice(i, startIdx);
      i = startIdx + openTag.length;
      inThink = true;
    } else {
      const endIdx = raw.indexOf(closeTag, i);
      if (endIdx === -1) {
        reasoning += raw.slice(i);
        break;
      }
      reasoning += raw.slice(i, endIdx);
      i = endIdx + closeTag.length;
      inThink = false;
    }
  }

  return {
    content: content.replace(/^\n+/, ""),
    reasoning: reasoning.trim(),
    inThink,
  };
}

export async function streamChatCompletion(
  params: StreamChatParams
): Promise<StreamUpdate> {
  const sendRequest = async (includeTools: boolean) => {
    const body: Record<string, unknown> = {
      messages: params.messages,
      temperature: params.temperature,
      top_p: params.topP,
      stream: true,
      stream_options: { include_usage: true },
    };

    if (includeTools && params.tools && params.tools.length > 0) {
      body.tools = params.tools;
      body.tool_choice = "auto";
    }

    if (typeof params.enableThinking === "boolean") {
      body.chat_template_kwargs = {
        enable_thinking: params.enableThinking,
      };
    }

    return fetch(`${params.serverUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(params.apiKey ? { Authorization: `Bearer ${params.apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal: params.signal,
    });
  };

  let resp = await sendRequest(true);

  // Fallback automático se um modelo/servidor antigo não suportar parâmetro tools
  if (!resp.ok && params.tools && params.tools.length > 0) {
    const peekText = await resp.clone().text().catch(() => "");
    const lower = peekText.toLowerCase();
    if (
      lower.includes("jinja") ||
      lower.includes("tool") ||
      resp.status === 501
    ) {
      resp = await sendRequest(false);
    }
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    try {
      const parsedErr = JSON.parse(errText);
      const errObj = parsedErr?.error;
      const errType = String(errObj?.type ?? "");
      const errMsg = String(errObj?.message ?? "");
      if (
        errType === "exceed_context_size_error" ||
        errMsg.toLowerCase().includes("exceeds the available context size")
      ) {
        const reqMatch = errMsg.match(/request\s*\((\d+)\s*tokens?\)/i);
        const ctxMatch = errMsg.match(/context size\s*\((\d+)\s*tokens?\)/i);
        const needed =
          typeof errObj?.n_prompt_tokens === "number"
            ? errObj.n_prompt_tokens
            : reqMatch
              ? Number(reqMatch[1])
              : null;
        const available =
          typeof errObj?.n_ctx === "number"
            ? errObj.n_ctx
            : ctxMatch
              ? Number(ctxMatch[1])
              : null;

        throw new ContextSizeExceededError(
          `A mensagem excedeu a memória atual da conversa (${available ?? "?"} tokens).`,
          needed,
          available
        );
      }
    } catch (e) {
      if (e instanceof ContextSizeExceededError) throw e;
    }

    throw new Error(
      `O servidor local respondeu com erro (${resp.status})${errText ? `: ${errText.slice(0, 160)}` : ""}`
    );
  }

  if (!resp.body) {
    throw new Error("O servidor não retornou um fluxo de resposta.");
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder("utf-8");

  let buffer = "";
  let rawContent = "";
  let nativeReasoning = "";
  let chunkCount = 0;
  let firstTokenAt: number | null = null;
  let lastTimingsTps: number | null = null;
  let completionTokens: number | null = null;
  let promptTokens: number | null = null;
  const toolCallsByIndex = new Map<number, ToolCallItem>();

  const collectToolCalls = (): ToolCallItem[] =>
    Array.from(toolCallsByIndex.entries())
      .sort(([a], [b]) => a - b)
      .map(([, tc]) => tc)
      .filter((tc) => tc.function.name.trim().length > 0);

  const buildUpdate = (done: boolean): StreamUpdate => {
    const parsed = splitInlineThinkTags(rawContent);
    const combinedReasoning = [nativeReasoning.trim(), parsed.reasoning]
      .filter(Boolean)
      .join("\n\n");

    const elapsedSec = firstTokenAt
      ? Math.max((performance.now() - firstTokenAt) / 1000, 0.05)
      : null;

    const estimatedTokens = completionTokens ?? chunkCount;
    const tps =
      lastTimingsTps ??
      (elapsedSec && estimatedTokens > 0
        ? Number((estimatedTokens / elapsedSec).toFixed(1))
        : null);

    const toolCalls = collectToolCalls();
    const isThinking =
      !done &&
      toolCalls.length === 0 &&
      (parsed.inThink ||
        (nativeReasoning.length > 0 && parsed.content.trim().length === 0));

    return {
      content: parsed.content,
      reasoning: combinedReasoning,
      isThinking,
      toolCalls,
      tokensPerSec: tps,
      completionTokens,
      promptTokens,
    };
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;

      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === "[DONE]") continue;

      try {
        const json = JSON.parse(dataStr);

        if (json.timings?.predicted_per_second) {
          lastTimingsTps = Number(
            Number(json.timings.predicted_per_second).toFixed(1)
          );
        }

        if (json.usage) {
          if (typeof json.usage.completion_tokens === "number") {
            completionTokens = json.usage.completion_tokens;
          }
          if (typeof json.usage.prompt_tokens === "number") {
            promptTokens = json.usage.prompt_tokens;
          }
        }

        const delta = json.choices?.[0]?.delta;
        if (delta) {
          const rPart = delta.reasoning_content ?? delta.reasoning;
          if (typeof rPart === "string" && rPart.length > 0) {
            if (!firstTokenAt) firstTokenAt = performance.now();
            nativeReasoning += rPart;
            chunkCount += 1;
          }
          if (typeof delta.content === "string" && delta.content.length > 0) {
            if (!firstTokenAt) firstTokenAt = performance.now();
            rawContent += delta.content;
            chunkCount += 1;
          }
          if (Array.isArray(delta.tool_calls)) {
            if (!firstTokenAt) firstTokenAt = performance.now();
            for (const tcDelta of delta.tool_calls) {
              const idx = typeof tcDelta.index === "number" ? tcDelta.index : 0;
              const existing = toolCallsByIndex.get(idx) ?? {
                id: tcDelta.id || `call_${Date.now()}_${idx}`,
                type: "function" as const,
                function: { name: "", arguments: "" },
              };
              if (tcDelta.id) existing.id = tcDelta.id;
              if (tcDelta.function?.name) {
                existing.function.name += tcDelta.function.name;
              }
              if (typeof tcDelta.function?.arguments === "string") {
                existing.function.arguments += tcDelta.function.arguments;
              }
              toolCallsByIndex.set(idx, existing);
            }
          }
          params.onUpdate(buildUpdate(false));
        }
      } catch {
        // Ignora fragmentos SSE incompletos/não JSON
      }
    }
  }

  const finalUpdate = buildUpdate(true);
  params.onUpdate(finalUpdate);
  return finalUpdate;
}
