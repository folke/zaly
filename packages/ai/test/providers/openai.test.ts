import type { Content, Message, Tool } from "../../src/types.ts"

import { describe, expect, test } from "vitest"
import { Model } from "../../src/model.ts"
import { builtinOverrides } from "../../src/models/overrides.ts"
import { collect } from "../../src/provider.ts"
import { createOpenAI } from "../../src/providers/openai.ts"
import { recordFetch, sseResponse, streamReq } from "../helpers/sse.ts"

// ── Request translation ──────────────────────────────────────────────────
// We don't export `buildRequest`; assert on the body the adapter actually
// sends to `fetch` — behavioural, not unit.

describe("openai: request translation", () => {
  test("awaits the message hook in order for every expanded wire message", async () => {
    const source: Message = {
      role: "tool",
      content: [
        { type: "tool-result", id: "first", name: "read", content: "First file" },
        {
          type: "tool-result",
          id: "second",
          name: "read",
          content: [
            { type: "image", mime: "image/png", source: { type: "base64", data: "iVBORw0K" } },
          ],
        },
      ],
    }
    const original = structuredClone(source)
    const events: string[] = []
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    const req = streamReq({
      model: "m",
      messages: [source],
      quirks: {
        async onOpenAIMessage(message, ctx) {
          expect(ctx.source).toBe(source)
          expect(ctx.model).toBe(req.model)
          events.push(`start:${message.role}`)
          await Promise.resolve()
          events.push(`end:${message.role}`)
          return message.role === "tool"
            ? { ...message, content: `hook: ${message.content}` }
            : message
        },
      },
    })
    await drain(provider.stream(req))
    expect(events).toEqual([
      "start:tool",
      "end:tool",
      "start:tool",
      "end:tool",
      "start:user",
      "end:user",
    ])
    const body = recorded[0].body as { messages: unknown[] }
    expect(body.messages).toMatchObject([
      { role: "tool", tool_call_id: "first", content: "hook: First file" },
      {
        role: "tool",
        tool_call_id: "second",
        content: "hook: \n[attachments delivered as the next user message]",
      },
      {
        role: "user",
        content: [{ type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0K" } }],
      },
    ])
    expect(source).toEqual(original)
  })

  test("system + user string content", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [
            { content: "be concise", role: "system" },
            { content: "hi", role: "user" },
          ],
          model: "gpt-4o-mini",
        })
      )
    )

    const body = recorded[0].body as Record<string, unknown>
    expect(body.model).toBe("gpt-4o-mini")
    expect(body.stream).toBe(true)
    expect(body.messages).toEqual([
      { content: "be concise", role: "system" },
      { content: "hi", role: "user" },
    ])
  })

  test("prompt[] is prepended as a single system message, joined with blank lines", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [{ content: "hi", role: "user" }],
          model: "gpt-4o-mini",
          prompt: ["You are a tutor.", "Always show your work."],
        })
      )
    )

    const body = recorded[0].body as { messages: unknown[] }
    expect(body.messages[0]).toEqual({
      content: "You are a tutor.\n\nAlways show your work.",
      role: "system",
    })
    expect(body.messages[1]).toEqual({ content: "hi", role: "user" })
  })

  test("prompt[] composes with existing role:'system' messages", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [
            { content: "be concise", role: "system" },
            { content: "hi", role: "user" },
          ],
          model: "gpt-4o-mini",
          prompt: ["You are a tutor."],
        })
      )
    )

    const body = recorded[0].body as { messages: unknown[] }
    // Durable prompt first, interleaved system second, user last.
    expect(body.messages).toEqual([
      { content: "You are a tutor.", role: "system" },
      { content: "be concise", role: "system" },
      { content: "hi", role: "user" },
    ])
  })

  test("empty prompt[] is a no-op", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [{ content: "hi", role: "user" }],
          model: "gpt-4o-mini",
          prompt: [],
        })
      )
    )
    const body = recorded[0].body as { messages: unknown[] }
    expect(body.messages).toEqual([{ content: "hi", role: "user" }])
  })

  test("user message with ImagePart serializes to image_url (base64 → data: URL)", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [
            {
              content: [
                { text: "what is this?", type: "text" },
                {
                  detail: "high",
                  mime: "image/png",
                  source: { data: "iVBORw0K", type: "base64" },
                  type: "image",
                },
              ],
              role: "user",
            },
          ],
          model: "gpt-4o-mini",
        })
      )
    )
    const body = recorded[0].body as { messages: { content: unknown[] }[] }
    expect(body.messages[0].content).toEqual([
      { text: "what is this?", type: "text" },
      {
        image_url: { detail: "high", url: "data:image/png;base64,iVBORw0K" },
        type: "image_url",
      },
    ])
  })

  test("user message with ImagePart (url source) passes the url through", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [
            {
              content: [
                {
                  mime: "image/jpeg",
                  source: { type: "url", url: "https://example.com/cat.jpg" },
                  type: "image",
                },
              ],
              role: "user",
            },
          ],
          model: "gpt-4o-mini",
        })
      )
    )
    const body = recorded[0].body as { messages: { content: unknown[] }[] }
    expect(body.messages[0].content).toEqual([
      {
        image_url: { url: "https://example.com/cat.jpg" },
        type: "image_url",
      },
    ])
  })

  test("user message with AudioPart serializes to input_audio (mp3)", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [
            {
              content: [
                {
                  mime: "audio/mpeg",
                  source: { data: "//uQxAA...", type: "base64" },
                  type: "audio",
                },
              ],
              role: "user",
            },
          ],
          model: "gpt-4o-audio-preview",
        })
      )
    )
    const body = recorded[0].body as { messages: { content: unknown[] }[] }
    expect(body.messages[0].content).toEqual([
      { input_audio: { data: "//uQxAA...", format: "mp3" }, type: "input_audio" },
    ])
  })

  test("user message with AudioPart serializes to input_audio (wav)", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [
            {
              content: [
                { mime: "audio/wav", source: { data: "RIFF...", type: "base64" }, type: "audio" },
              ],
              role: "user",
            },
          ],
          model: "gpt-4o-audio-preview",
        })
      )
    )
    const body = recorded[0].body as { messages: { content: unknown[] }[] }
    expect(body.messages[0].content).toEqual([
      { input_audio: { data: "RIFF...", format: "wav" }, type: "input_audio" },
    ])
  })

  test("AudioPart with URL source throws (not accepted by Chat Completions)", async () => {
    const { fetch } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await expect(
      drain(
        provider.stream(
          streamReq({
            messages: [
              {
                content: [
                  {
                    mime: "audio/mpeg",
                    source: { type: "url", url: "https://example.com/x.mp3" },
                    type: "audio",
                  },
                ],
                role: "user",
              },
            ],
            model: "gpt-4o-audio-preview",
          })
        )
      )
    ).rejects.toThrow(/base64 source/)
  })

  test("user TextPart[] becomes content-parts array", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [
            {
              content: [
                { text: "first ", type: "text" },
                { text: "second", type: "text" },
              ],
              role: "user",
            },
          ],
          model: "gpt-4o-mini",
        })
      )
    )

    const body = recorded[0].body as { messages: unknown[] }
    expect(body.messages[0]).toEqual({
      content: [
        { text: "first ", type: "text" },
        { text: "second", type: "text" },
      ],
      role: "user",
    })
  })

  test("assistant with interleaved parts flattens text and buckets tool_calls", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    const asst: Message = {
      content: [
        { text: "Let me check.", type: "text" },
        { params: { city: "Tokyo" }, id: "c1", name: "get_weather", type: "tool-call" },
        { text: " And also:", type: "text" },
        { params: { city: "Tokyo" }, id: "c2", name: "get_forecast", type: "tool-call" },
      ],
      role: "assistant",
    }
    await drain(
      provider.stream(
        streamReq({
          messages: [{ content: "x", role: "user" }, asst, { content: "y", role: "user" }],
          model: "gpt-4o-mini",
        })
      )
    )

    const body = recorded[0].body as { messages: unknown[] }
    expect(body.messages[1]).toEqual({
      content: "Let me check. And also:",
      role: "assistant",
      tool_calls: [
        {
          function: { arguments: '{"city":"Tokyo"}', name: "get_weather" },
          id: "c1",
          type: "function",
        },
        {
          function: { arguments: '{"city":"Tokyo"}', name: "get_forecast" },
          id: "c2",
          type: "function",
        },
      ],
    })
  })

  test("reasoning parts are dropped on the wire", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [
            { content: "x", role: "user" },
            {
              content: [
                { text: "thinking…", type: "reasoning" },
                { text: "answer", type: "text" },
              ],
              role: "assistant",
            },
          ],
          model: "gpt-4o-mini",
        })
      )
    )

    const body = recorded[0].body as { messages: unknown[] }
    expect(body.messages[1]).toEqual({ content: "answer", role: "assistant" })
  })

  test("tool role → separate message with tool_call_id", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [
            { content: "x", role: "user" },
            {
              content: [
                {
                  params: {},
                  id: "c1",
                  name: "get_weather",
                  taskId: "host-task",
                  type: "tool-call",
                },
              ],
              role: "assistant",
            },
            {
              content: [
                {
                  content: '{"temp":18}',
                  id: "c1",
                  meta: { secret: "not-model-content" },
                  name: "get_weather",
                  result: { temp: 18 },
                  taskId: "host-task",
                  type: "tool-result",
                },
              ],
              role: "tool",
            },
          ],
          model: "gpt-4o-mini",
        })
      )
    )

    const body = recorded[0].body as { messages: unknown[] }
    expect(JSON.stringify(body)).not.toContain("host-task")
    expect(body.messages[2]).toEqual({
      content: '{"temp":18}',
      role: "tool",
      tool_call_id: "c1",
    })
  })

  test("tool result with attachments spills into a synthetic user message", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [
            { content: "x", role: "user" },
            {
              content: [{ params: {}, id: "c1", name: "shot", type: "tool-call" }],
              role: "assistant",
            },
            {
              content: [
                {
                  content: [
                    { text: "screenshot:", type: "text" },
                    {
                      mime: "image/png",
                      source: { data: "iVBORw0K", type: "base64" },
                      type: "image",
                    },
                  ],
                  id: "c1",
                  name: "shot",
                  type: "tool-result",
                },
              ],
              role: "tool",
            },
          ],
          model: "gpt-4o-mini",
        })
      )
    )
    const body = recorded[0].body as { messages: { role: string; content: unknown }[] }
    // Tool message: stringified text body + marker; attachments not embedded.
    expect(body.messages[2]).toMatchObject({
      role: "tool",
      tool_call_id: "c1",
    })
    expect(body.messages[2].content).toMatch(/screenshot/)
    expect(body.messages[2].content).toMatch(/attachments delivered/)
    // Synthetic user message right after, carrying the image part.
    expect(body.messages[3]).toEqual({
      content: [{ image_url: { url: "data:image/png;base64,iVBORw0K" }, type: "image_url" }],
      role: "user",
    })
  })

  test("tools are translated to OpenAI function shape", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    const tool: Tool = {
      desc: "fetch weather",
      call: async () => ({}),
      params: { properties: { city: { type: "string" } }, type: "object" },
      name: "get_weather",
      validator: {
        cleanParams: async (x: unknown) => x,
        validateParams: async (x: unknown) => x,
      },
    }
    await drain(
      provider.stream(
        streamReq({
          messages: [{ content: "x", role: "user" }],
          model: "gpt-4o-mini",
          tools: [tool],
        })
      )
    )

    const body = recorded[0].body as { tools?: unknown[] }
    expect(body.tools).toEqual([
      {
        function: {
          description: "fetch weather",
          name: "get_weather",
          parameters: { properties: { city: { type: "string" } }, type: "object" },
        },
        type: "function",
      },
    ])
  })

  test("toolChoice string is translated", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    const tool: Tool = {
      call: async () => ({}),
      params: { type: "object" },
      name: "t",
      validator: {
        cleanParams: async (x: unknown) => x,
        validateParams: async (x: unknown) => x,
      },
    }
    await drain(
      provider.stream(
        streamReq({
          messages: [{ content: "x", role: "user" }],
          model: "m",
          toolChoice: "required",
          tools: [tool],
        })
      )
    )
    expect((recorded[0].body as { tool_choice?: unknown }).tool_choice).toBe("required")
  })

  test("toolChoice: { name } becomes function shape", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    const tool: Tool = {
      call: async () => ({}),
      params: { type: "object" },
      name: "t",
      validator: {
        cleanParams: async (x: unknown) => x,
        validateParams: async (x: unknown) => x,
      },
    }
    await drain(
      provider.stream(
        streamReq({
          messages: [{ content: "x", role: "user" }],
          model: "m",
          toolChoice: { name: "t" },
          tools: [tool],
        })
      )
    )
    expect((recorded[0].body as { tool_choice?: unknown }).tool_choice).toEqual({
      function: { name: "t" },
      type: "function",
    })
  })

  test("strictTools sets function.strict", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    const tool: Tool = {
      call: async () => ({}),
      params: { type: "object" },
      name: "t",
      validator: {
        cleanParams: async (x: unknown) => x,
        validateParams: async (x: unknown) => x,
      },
    }
    await drain(
      provider.stream(
        streamReq({
          messages: [{ content: "x", role: "user" }],
          model: "m",
          strictTools: true,
          tools: [tool],
        })
      )
    )

    const body = recorded[0].body as { tools: [{ function: { strict?: boolean } }] }
    expect(body.tools[0].function.strict).toBe(true)
  })

  test("reasoning.effort translates to reasoning_effort", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [{ content: "x", role: "user" }],
          model: "gpt-5",
          reasoning: "high",
        })
      )
    )
    expect((recorded[0].body as { reasoning_effort?: unknown }).reasoning_effort).toBe("high")
  })

  test("reasoning.effort: 'off' omits the field", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [{ content: "x", role: "user" }],
          model: "gpt-5",
          reasoning: "off",
        })
      )
    )
    expect((recorded[0].body as { reasoning_effort?: unknown }).reasoning_effort).toBeUndefined()
  })

  test("reasoning.effort: 'xhigh' collapses to 'high'", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [{ content: "x", role: "user" }],
          model: "gpt-5",
          reasoning: "xhigh",
        })
      )
    )
    expect((recorded[0].body as { reasoning_effort?: unknown }).reasoning_effort).toBe("high")
  })

  test("responseFormat: 'json' maps to json_object", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [{ content: "x", role: "user" }],
          model: "m",
          responseFormat: { type: "json" },
        })
      )
    )
    expect((recorded[0].body as { response_format?: unknown }).response_format).toEqual({
      type: "json_object",
    })
  })

  test("responseFormat: 'json_schema' maps to the full shape", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          messages: [{ content: "x", role: "user" }],
          model: "m",
          responseFormat: {
            name: "Person",
            schema: { properties: { name: { type: "string" } }, type: "object" },
            strict: true,
            type: "json_schema",
          },
        })
      )
    )
    expect((recorded[0].body as { response_format?: unknown }).response_format).toEqual({
      json_schema: {
        name: "Person",
        schema: { properties: { name: { type: "string" } }, type: "object" },
        strict: true,
      },
      type: "json_schema",
    })
  })

  test("maxTokens defaults to max_tokens wire field without quirks", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          maxTokens: 123,
          messages: [{ content: "x", role: "user" }],
          model: "m",
        })
      )
    )
    const body = recorded[0].body as Record<string, unknown>
    expect(body.max_tokens).toBe(123)
    expect(body.max_completion_tokens).toBeUndefined()
  })

  test("quirks.maxTokensField routes maxTokens to max_completion_tokens", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await drain(
      provider.stream(
        streamReq({
          maxTokens: 123,
          messages: [{ content: "x", role: "user" }],
          model: "gpt-5",
          quirks: { maxTokensField: "max_completion_tokens" },
        })
      )
    )
    const body = recorded[0].body as Record<string, unknown>
    expect(body.max_completion_tokens).toBe(123)
    expect(body.max_tokens).toBeUndefined()
  })

  test("auth + custom headers are merged", async () => {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({
      apiKey: "secret",
      fetch,
      headers: { "X-Stainless": "zaly" },
    })
    await drain(
      provider.stream(streamReq({ messages: [{ content: "x", role: "user" }], model: "m" }))
    )

    expect(recorded[0].headers.authorization).toBe("Bearer secret")
    expect(recorded[0].headers["x-stainless"]).toBe("zaly")
    expect(recorded[0].headers["content-type"]).toBe("application/json")
  })
})

// ── SSE parsing ──────────────────────────────────────────────────────────

describe("openai: stream parsing", () => {
  test("text deltas are emitted in order", async () => {
    const { fetch } = recordFetch(
      sseResponse([
        chunk({ content: "Hello" }),
        chunk({ content: ", " }),
        chunk({ content: "world" }),
        finishChunk({ finish_reason: "stop" }),
      ])
    )
    const provider = createOpenAI({ apiKey: "test", fetch })
    const events = await drain(
      provider.stream(streamReq({ messages: [{ content: "hi", role: "user" }], model: "m" }))
    )
    const deltas = events
      .filter((e) => e.type === "text-delta")
      .map((e) => (e as { delta: string }).delta)
    expect(deltas).toEqual(["Hello", ", ", "world"])
    const finish = events.find((e) => e.type === "finish")
    expect(finish).toMatchObject({ finishReason: "stop" })
  })

  test("tool call streams are buffered and emitted as one complete event", async () => {
    const { fetch } = recordFetch(
      sseResponse([
        toolStart(0, "call_1", "get_weather"),
        toolArgs(0, '{"c'),
        toolArgs(0, 'ity":'),
        toolArgs(0, '"Tokyo"}'),
        finishChunk({ finish_reason: "tool_calls" }),
      ])
    )
    const provider = createOpenAI({ apiKey: "test", fetch })
    const events = await drain(
      provider.stream(streamReq({ messages: [{ content: "q", role: "user" }], model: "m" }))
    )
    const calls = events.filter((e) => e.type === "tool-call")
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({
      params: '{"city":"Tokyo"}',
      id: "call_1",
      name: "get_weather",
      type: "tool-call",
    })
    const finish = events.find((e) => e.type === "finish")
    expect(finish).toMatchObject({ finishReason: "tool-calls" })
  })

  test("multiple tool calls are streamed by index", async () => {
    const { fetch } = recordFetch(
      sseResponse([
        toolStart(0, "c1", "a"),
        toolStart(1, "c2", "b"),
        toolArgs(0, "{}"),
        toolArgs(1, "{}"),
        finishChunk({ finish_reason: "tool_calls" }),
      ])
    )
    const provider = createOpenAI({ apiKey: "test", fetch })
    const events = await drain(
      provider.stream(streamReq({ messages: [{ content: "q", role: "user" }], model: "m" }))
    )
    const calls = events.filter((e) => e.type === "tool-call")
    expect(calls).toHaveLength(2)
    expect(calls.map((c) => (c as { id: string }).id).toSorted()).toEqual(["c1", "c2"])
  })

  test("malformed tool-call JSON falls back to raw string", async () => {
    const { fetch } = recordFetch(
      sseResponse([
        toolStart(0, "c1", "t"),
        toolArgs(0, "{not valid"),
        finishChunk({ finish_reason: "tool_calls" }),
      ])
    )
    const provider = createOpenAI({ apiKey: "test", fetch })
    const events = await drain(
      provider.stream(streamReq({ messages: [{ content: "q", role: "user" }], model: "m" }))
    )
    const call = events.find((e) => e.type === "tool-call") as { params: unknown }
    expect(call.params).toBe("{not valid")
  })

  test("usage with cached_tokens maps to cacheRead", async () => {
    const { fetch } = recordFetch(
      sseResponse([
        chunk({ content: "ok" }),
        finishChunk({
          finish_reason: "stop",
          usage: {
            completion_tokens: 7,
            prompt_tokens: 123,
            prompt_tokens_details: { cached_tokens: 80 },
          },
        }),
      ])
    )
    const provider = createOpenAI({ apiKey: "test", fetch })
    const events = await drain(
      provider.stream(streamReq({ messages: [{ content: "q", role: "user" }], model: "m" }))
    )
    const finish = events.find((e) => e.type === "finish") as {
      usage: { input: number; output: number; cacheRead?: number }
    }
    // `input` is the *uncached* portion (full-rate billing), so we
    // subtract `cached_tokens` from OpenAI's inclusive `prompt_tokens`.
    // 123 - 80 = 43.
    expect(finish.usage).toEqual({ cacheRead: 80, input: 43, output: 7 })
  })

  test.each([
    ["length", "length"],
    ["tool_calls", "tool-calls"],
    [undefined, "other"],
  ])("a usage-only chunk preserves finish_reason %s", async (reason, finishReason) => {
    const { fetch } = recordFetch(
      sseResponse([
        // oxlint-disable-next-line unicorn/no-null -- OpenAI sends null usage before the trailer.
        { choices: [{ delta: { content: "x" }, finish_reason: reason }], usage: null },
        { choices: [], usage: { completion_tokens: 7, prompt_tokens: 123 } },
      ])
    )
    const provider = createOpenAI({ apiKey: "test", fetch })
    const events = await drain(
      provider.stream(streamReq({ messages: [{ content: "q", role: "user" }], model: "m" }))
    )
    expect(events.filter((e) => e.type === "finish")).toEqual([
      { finishReason, type: "finish", usage: { input: 123, output: 7 } },
    ])
  })

  test("non-ok response throws with status + body", async () => {
    const { fetch } = recordFetch(new Response("no access", { status: 401 }))
    const provider = createOpenAI({ apiKey: "test", fetch })
    await expect(
      drain(provider.stream(streamReq({ messages: [{ content: "q", role: "user" }], model: "m" })))
    ).rejects.toThrow(/401.*no access/)
  })
})

describe("openai: collect integration", () => {
  test("collect assembles text + tool-call parts in emission order", async () => {
    const { fetch } = recordFetch(
      sseResponse([
        chunk({ content: "Let me " }),
        chunk({ content: "check." }),
        toolStart(0, "c1", "get_weather"),
        toolArgs(0, '{"city":"Tokyo"}'),
        finishChunk({ finish_reason: "tool_calls" }),
      ])
    )
    const provider = createOpenAI({ apiKey: "test", fetch })
    const { finishReason, message } = await collect(
      provider.stream(streamReq({ messages: [{ content: "q", role: "user" }], model: "m" }))
    )
    expect(finishReason).toBe("tool-calls")
    expect(message.content).toEqual([
      { text: "Let me check.", type: "text" },
      {
        params: '{"city":"Tokyo"}',
        id: "c1",
        name: "get_weather",
        type: "tool-call",
      },
    ])
  })
})

// ── helpers ──────────────────────────────────────────────────────────────

describe("openai: Google thought signatures", () => {
  const model = "gemini-3-flash"
  const bypass = { google: { thought_signature: "skip_thought_signature_validator" } }
  type Call = { id: string; extra_content?: Record<string, unknown> }
  const history = (owner?: string, wire?: Record<string, unknown>): Message[] => [
    { role: "user", content: "Read the files" },
    {
      role: "assistant",
      meta: owner ? { modelId: owner } : undefined,
      content: [
        {
          type: "tool-call",
          id: "first",
          name: "read",
          params: { path: "README.md" },
          ...(wire ? { wire } : {}),
        },
        { type: "tool-call", id: "second", name: "read", params: { path: "OTHER.md" } },
      ],
    },
    {
      role: "tool",
      content: [
        { type: "tool-result", id: "first", name: "read", content: "First file" },
        { type: "tool-result", id: "second", name: "read", content: "Second file" },
      ],
    },
  ]
  async function request(messages: Message[], google = true, viaModel = false): Promise<Call[]> {
    const { fetch, recorded } = recordFetch(sseResponse([finishChunk()]))
    const provider = createOpenAI({ apiKey: "test", fetch })
    const req = streamReq({
      model,
      messages,
      quirks: google ? builtinOverrides.google!.quirks : {},
    })
    await (viaModel
      ? new Model({ id: model, spec: req.model, provider }).stream(req.ctx, req.opts)
      : drain(provider.stream(req)))
    const body = recorded[0].body as { messages: { role: string; tool_calls?: Call[] }[] }
    return body.messages.find((message) => message.role === "assistant")!.tool_calls!
  }

  test("synthetic calls get a bypass on the first call, not unsigned siblings", async () => {
    const messages = history()
    const calls = await request(messages)
    expect(calls[0].extra_content).toEqual(bypass)
    expect(calls[1].extra_content).toBeUndefined()
    const assistant = messages[1]
    if (assistant.role !== "assistant" || !Array.isArray(assistant.content))
      throw new Error("Expected assistant")
    expect(assistant.content[0]).not.toHaveProperty("wire")
  })

  test("foreign signatures are discarded before adding Google's bypass", async () => {
    const calls = await request(
      history("other/model", {
        extra_content: { google: { thought_signature: "foreign" }, secret: "foreign metadata" },
      }),
      true,
      true
    )
    expect(calls[0].extra_content).toEqual(bypass)
    expect(calls[1].extra_content).toBeUndefined()
  })

  test.each([{ owner: model }, { owner: undefined }])(
    "real signatures and other wire metadata are preserved for owner $owner",
    async ({ owner }) => {
      const extra = {
        google: { thought_signature: "real-signature", other: "keep" },
        other: "keep",
      }
      const calls = await request(history(owner, { extra_content: extra }))
      expect(calls[0].extra_content).toEqual(extra)
      expect(calls[1].extra_content).toBeUndefined()
    }
  )

  test("missing same-model signatures aren't silently replaced with a bypass", async () => {
    const calls = await request(history(model))
    expect(calls.every((call) => call.extra_content === undefined)).toBe(true)
  })

  test("non-Google requests don't receive Google's synthetic signature", async () => {
    const calls = await request(history(), false)
    expect(calls.every((call) => call.extra_content === undefined)).toBe(true)
  })

  test("foreign metadata doesn't leak into a different OpenAI-compatible provider", async () => {
    const calls = await request(
      history("other/model", { extra_content: { google: { thought_signature: "foreign" } } }),
      false,
      true
    )
    expect(calls.every((call) => call.extra_content === undefined)).toBe(true)
  })

  test("streamed signatures survive collection and JSON history replay", async () => {
    const extra = { google: { thought_signature: "streamed-signature" } }
    const { fetch, recorded } = recordFetch(() =>
      sseResponse([
        {
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "first",
                    type: "function",
                    function: { name: "read", arguments: '{"path":"README.md"}' },
                  },
                ],
              },
            },
          ],
        },
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, extra_content: extra }] } }] },
        finishChunk({ finish_reason: "tool_calls" }),
      ])
    )
    const provider = createOpenAI({ apiKey: "test", fetch })
    const opts = { model, quirks: builtinOverrides.google!.quirks }
    const first = await collect(
      provider.stream(streamReq({ ...opts, messages: [{ role: "user", content: "Read" }] }))
    )
    const serialized = JSON.stringify(first.message)
    const saved = JSON.parse(serialized) as Message<"assistant">
    saved.meta = { ...saved.meta, modelId: model }
    await drain(
      provider.stream(
        streamReq({
          ...opts,
          messages: [
            saved,
            {
              role: "tool",
              content: [{ type: "tool-result", id: "first", name: "read", content: "README" }],
            },
          ],
        })
      )
    )
    const body = recorded[1].body as { messages: { tool_calls?: Call[] }[] }
    expect(body.messages[0].tool_calls?.[0].extra_content).toEqual(extra)
  })
})

async function drain<T>(stream: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const ev of stream) out.push(ev)
  return out
}

function chunk(delta: Record<string, unknown>) {
  return {
    choices: [{ delta, index: 0 }],
  }
}

function finishChunk(opts: { finish_reason?: string; usage?: Record<string, unknown> } = {}) {
  return {
    choices: [{ delta: {}, finish_reason: opts.finish_reason ?? "stop", index: 0 }],
    usage: opts.usage ?? { completion_tokens: 5, prompt_tokens: 10 },
  }
}

function toolStart(index: number, id: string, name: string) {
  return chunk({
    tool_calls: [{ function: { arguments: "", name }, id, index, type: "function" }],
  })
}

function toolArgs(index: number, args: string) {
  return chunk({
    tool_calls: [{ function: { arguments: args }, index }],
  })
}

test.each([false, true])(
  "system images survive multimodal conversion (task header: %s)",
  async (withTaskHeader) => {
    const { fetch, recorded } = recordFetch(sseResponse([]))
    const content: Content = [
      { type: "text", text: "Screenshot ready" },
      {
        type: "image",
        mime: "image/png",
        source: { type: "base64", data: "iVBORw0K" },
        detail: "high",
      },
      { type: "text", text: "Second view" },
      {
        type: "image",
        mime: "image/jpeg",
        source: { type: "url", url: "https://example.com/view.jpg" },
      },
    ]
    const provider = createOpenAI({ apiKey: "test", fetch })
    await collect(
      provider.stream(
        streamReq({
          model: "test",
          prompt: ["Durable instructions"],
          messages: [
            { role: "user", content: "Check the screenshot" },
            {
              role: "system",
              content: withTaskHeader
                ? [{ type: "meta", tag: "task", data: { id: "screenshot" } }, ...content]
                : content,
            },
          ],
        })
      )
    )
    const messages = (recorded[0].body as Record<string, unknown>).messages as {
      role: string
      content: string | { type: string; text?: string }[]
    }[]
    expect(messages).toHaveLength(3)
    expect(messages[0]).toEqual({ role: "system", content: "Durable instructions" })
    expect(messages[2].role).toBe("system")
    expect(Array.isArray(messages[2].content)).toBe(true)
    const blocks = messages[2].content as { type: string; text?: string }[]
    expect(blocks.filter((part) => part.type === "image_url")).toEqual([
      { type: "image_url", image_url: { detail: "high", url: "data:image/png;base64,iVBORw0K" } },
      { type: "image_url", image_url: { url: "https://example.com/view.jpg" } },
    ])
    const text = blocks
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n")
    expect(text).toContain("Screenshot ready")
    expect(text).toContain("Second view")
    if (withTaskHeader) expect(text).toContain("<task>")
  }
)

test("text-only system parts remain a string for compatible endpoints", async () => {
  const { fetch, recorded } = recordFetch(sseResponse([]))
  await collect(
    createOpenAI({ apiKey: "test", fetch }).stream(
      streamReq({
        model: "test",
        messages: [
          {
            role: "system",
            content: [
              { type: "meta", tag: "task", data: { id: "text" } },
              { type: "text", text: "Finished" },
            ],
          },
        ],
      })
    )
  )
  const { messages } = recorded[0].body as { messages: { role: string; content: string }[] }
  expect(messages[0].role).toBe("system")
  expect(typeof messages[0].content).toBe("string")
  expect(messages[0].content).toContain("<task>")
  expect(messages[0].content).toContain("Finished")
})
