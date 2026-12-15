import { InputError } from "./media.mjs";

const limit = 2 * 1024 * 1024;
const incomplete = () =>
  new InputError("Провайдер прервал ответ. Попробуй ещё раз.");

// Stream only a leading, top-level JSON string named "text". Never forward
// tool arguments, captions, model thought blocks, events, or transport errors.
function visibleText(raw) {
  const head = /^\s*\{\s*"text"\s*:\s*"/u.exec(raw);
  if (!head) return "";
  let i = head[0].length;
  while (i < raw.length) {
    if (raw[i] === '"') break;
    if (raw[i] === "\\") {
      if (i + 1 >= raw.length) break;
      if (raw[i + 1] === "u" && i + 6 > raw.length) break;
      i += raw[i + 1] === "u" ? 6 : 2;
    } else i++;
  }
  try {
    const text = JSON.parse('"' + raw.slice(head[0].length, i) + '"');
    return text.length <= 4000 ? text.replace(/[\ud800-\udbff]$/u, "") : "";
  } catch {
    return "";
  }
}

export function readUsage(id, data) {
  const usage = data?.usageMetadata ?? data?.usage;
  if (!usage) return;
  const input =
    usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount;
  const output =
    usage.output_tokens ??
    usage.completion_tokens ??
    (usage.candidatesTokenCount != null
      ? usage.candidatesTokenCount + (usage.thoughtsTokenCount ?? 0)
      : undefined);
  if (
    !Number.isSafeInteger(input) ||
    input < 0 ||
    !Number.isSafeInteger(output) ||
    output < 0
  )
    return;
  return { input, output };
}

export async function providerReply(
  response,
  id,
  { onText, onUsage, tool = "titan_edit_plan", signal } = {},
) {
  if (!response.body) throw incomplete();
  const stream = response.headers
    .get("content-type")
    ?.includes("text/event-stream");
  let bytes = 0,
    buffer = "",
    content = "",
    sent = 0,
    done = false,
    usage,
    toolIndex,
    inputTokens;
  function piece(value) {
    if (!value || typeof value !== "string") return;
    content += value;
    if (content.length > 131072)
      throw new InputError("Слишком большой ответ модели.");
    if (onText && sent < 4000 && content.length < 26000) {
      const visible = visibleText(content);
      if (visible.length > sent) {
        onText(visible.slice(sent));
        sent = visible.length;
      }
    }
  }
  function event(block) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data || data === "[DONE]") return;
    const e = JSON.parse(data);
    if (
      e.error ||
      e.type === "error" ||
      e.type === "response.failed" ||
      e.type === "response.incomplete"
    )
      throw incomplete();
    if (id === "openai") {
      if (e.type === "response.output_text.delta") piece(e.delta);
      if (e.type === "response.completed") {
        done = true;
        usage = readUsage(id, e.response);
      }
    } else if (id === "anthropic") {
      if (e.type === "message_start")
        inputTokens = e.message?.usage?.input_tokens;
      if (
        e.type === "content_block_start" &&
        e.content_block?.type === "tool_use" &&
        e.content_block.name === tool
      )
        toolIndex = e.index;
      if (
        e.type === "content_block_delta" &&
        toolIndex != null &&
        e.index === toolIndex &&
        e.delta?.type === "input_json_delta"
      )
        piece(e.delta.partial_json);
      if (e.type === "message_delta") {
        if (e.delta?.stop_reason === "max_tokens") throw incomplete();
        usage = readUsage(id, {
          usage: { input_tokens: inputTokens, ...e.usage },
        });
      }
      if (e.type === "message_stop") done = true;
    } else if (id === "gemini") {
      const candidate = e.candidates?.[0];
      for (const p of candidate?.content?.parts ?? [])
        if (!p.thought) piece(p.text);
      if (candidate?.finishReason === "STOP") done = true;
      usage = readUsage(id, e) ?? usage;
    } else if (id === "deepseek") {
      piece(e.choices?.[0]?.delta?.content);
      if (e.choices?.[0]?.finish_reason === "stop") done = true;
      usage = readUsage(id, e) ?? usage;
    }
  }
  const decoder = new TextDecoder();
  for await (const data of response.body) {
    signal?.throwIfAborted();
    bytes += data.length;
    if (bytes > limit)
      throw new InputError("Ответ модели превышает лимит студии.");
    buffer += decoder.decode(data, { stream: true });
    if (stream) {
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop();
      blocks.forEach(event);
    }
  }
  buffer += decoder.decode();
  if (stream) {
    if (buffer.trim()) event(buffer);
    if (!done || !content.trim()) throw incomplete();
  } else {
    const result = JSON.parse(buffer);
    usage = readUsage(id, result);
    if (id === "anthropic")
      content = JSON.stringify(
        result.content?.find((c) => c.type === "tool_use" && c.name === tool)
          ?.input,
      );
    else if (id === "gemini")
      content = result.candidates?.[0]?.content?.parts
        ?.filter((p) => !p.thought)
        .map((p) => p.text)
        .join("");
    else if (id === "deepseek") content = result.choices?.[0]?.message?.content;
    else
      content = result.output
        ?.flatMap((item) => item.content ?? [])
        .find((item) => item.type === "output_text")?.text;
  }
  if (usage) onUsage?.(usage);
  if (!content || !content.trim()) throw incomplete();
  return content;
}
