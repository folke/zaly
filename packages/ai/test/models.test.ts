import type { AuthManager } from "../src/index.ts"
import type { ModelInfo, ModelProvider, ModelSpec, ModelsJson } from "../src/types.ts"

import { JsonFile } from "@zaly/shared/json"
import { describe, expect, test, vi } from "vitest"
import { getModel, loadCatalog, parseModelId, resolveModels, toModelSpec } from "../src/index.ts"
import { modelCollection } from "../src/model.ts"
import { ModelCatalog } from "../src/models/catalog.ts"
import { filterModel } from "../src/models/filter.ts"
import { builtinOverrides } from "../src/models/overrides.ts"

const customModel = (overrides: Partial<ModelInfo> = {}): ModelInfo => ({
  id: overrides.id ?? "mock-x/model-x",
  contextSize: 1000,
  maxTokens: 100,
  input: ["text"],
  name: "Model X",
  reasoning: false,
  ...overrides,
})

const customSpec = async (overrides: Partial<ModelSpec> = {}): Promise<ModelSpec> => {
  const provider = customProvider(overrides)
  const models = await resolveModels(provider, await loadCatalog())
  return toModelSpec(models[0], provider)
}

const customProvider = (overrides: Partial<ModelSpec> = {}): ModelProvider => {
  const [provider, model] = parseModelId(overrides.id ?? "mock-x/model-x")
  return {
    id: provider,
    name: "Mock",
    api: "mock",
    models: [customModel({ ...overrides, id: model })],
  }
}

test("models.dev reasoning options survive catalog import and spec resolution", async () => {
  const reasoning_options = [
    { type: "effort" as const, values: ["low" as const, "medium" as const, "high" as const] },
  ]
  const catalog = await ModelCatalog.load({
    anthropic: {
      id: "anthropic",
      name: "Anthropic",
      npm: "@ai-sdk/anthropic",
      doc: "https://example.com/models",
      models: {
        test: {
          id: "test",
          name: "Test",
          modalities: { input: ["text"], output: ["text"] },
          reasoning: true,
          reasoning_options,
          tool_call: true,
          limit: { context: 100_000, output: 4096 },
        },
      },
    },
  })
  expect(catalog.get("anthropic/test")?.reasoning_options).toEqual(reasoning_options)
})

describe("addModels / getModel", () => {
  test("custom registration is retrievable", async () => {
    const models = modelCollection()
    models.register(customProvider({ id: "mock-models-test/foo", name: "Foo" }))
    const m = await models.get("mock-models-test/foo")
    expect(m?.name).toBe("Foo")
  })

  test("custom registrations override built-ins with the same id", async () => {
    const models = modelCollection()
    models.register(customProvider({ id: "mock-models-test/override-target", name: "Custom" }))
    const m = await models.get("mock-models-test/override-target")
    expect(m?.name).toBe("Custom")
  })

  test("returns undefined for unknown ids", async () => {
    expect(await getModel("not-a-real-provider/not-a-real-model")).toBeUndefined()
  })
})

test("Google's OpenAI-compatible route enables thought signature handling", async () => {
  const catalog = await loadCatalog()
  const provider = catalog.provider("google")
  expect(provider?.api).toBe("openai")
  expect(provider?.quirks?.onOpenAIMessage).toBeTypeOf("function")
})

describe("filterModel", async () => {
  const visionModel: ModelSpec = await customSpec({
    id: "mock/vision",
    input: ["text", "image"],
    output: ["text", "image"],
    reasoning: true,
  })
  const textModel: ModelSpec = await customSpec({ id: "mock/text" })
  textModel.provider.env = ["MOCK_API_KEY"]

  test("reasoning filter narrows by capability", async () => {
    expect(await filterModel(visionModel, { reasoning: true })).toBe(true)
    expect(await filterModel(textModel, { reasoning: true })).toBe(false)
    expect(await filterModel(textModel, { reasoning: false })).toBe(true)
  })

  test("modality shorthand checks input modalities", async () => {
    expect(await filterModel(visionModel, { modality: "image" })).toBe(true)
    expect(await filterModel(textModel, { modality: "image" })).toBe(false)
  })

  test("modality object form narrows on output too", async () => {
    expect(await filterModel(visionModel, { modality: { output: ["text"] } })).toBe(true)
    expect(await filterModel(visionModel, { modality: { output: ["audio"] } })).toBe(false)
  })

  test("auth filter delegates to AuthProvider.getAuth", async () => {
    const yes = {
      getAuth: () => ({ apiKey: "k" }),
      needAuth: () => true,
    } as unknown as AuthManager
    const no = { getAuth: () => undefined, needAuth: () => true } as unknown as AuthManager
    expect(await filterModel(textModel, { auth: yes })).toBe(true)
    expect(await filterModel(textModel, { auth: no })).toBe(false)
  })

  test("no opts → always true", async () => {
    expect(await filterModel(textModel)).toBe(true)
  })
})

describe("builtinOverrides", () => {
  test("openai-codex returns no cloned models without an openai provider", async () => {
    const models = builtinOverrides["openai-codex"]?.models as (
      catalog: ModelCatalog
    ) => Promise<ModelInfo[]>
    const catalog = { provider: () => undefined } as unknown as ModelCatalog
    await expect(models(catalog)).resolves.toEqual([])
  })

  test("openai-codex clones cache-listed models with their exact context windows", async () => {
    const models = builtinOverrides["openai-codex"]?.models as (
      catalog: ModelCatalog
    ) => Promise<ModelInfo[]>
    const openai = customProvider({ id: "openai/gpt-5.5", contextSize: 500_000 })
    const openaiModels = openai.models as ModelInfo[]
    openaiModels.push(customModel({ id: "gpt-4", contextSize: 128_000 }))
    openaiModels.push(customModel({ id: "gpt-5.4-mini", contextSize: 300_000 }))
    openaiModels.push(customModel({ id: "gpt-6.1-sol", contextSize: 128_000 }))
    openaiModels.push(customModel({ id: "gpt-6.1-terra", contextSize: 1_000_000 }))
    openaiModels.push(customModel({ id: "gpt-6-astra", contextSize: 500_000 }))
    openaiModels.push(customModel({ id: "gpt-6-sol", contextSize: undefined }))
    openaiModels.push(customModel({ id: "toString", contextSize: 1 }))
    const catalog = {
      provider: (id: string) => (id === "openai" ? openai : undefined),
    } as unknown as ModelCatalog

    const cloned = await models(catalog)
    expect(cloned.map((m) => m.id)).toEqual([
      "gpt-6.1-sol",
      "gpt-6.1-terra",
      "gpt-6-astra",
      "gpt-6-sol",
    ])
    expect(cloned.map((m) => m.contextSize)).toEqual([500_000, 500_000, 272_000, 272_000])
    expect(openaiModels.find((m) => m.id === "gpt-6.1-sol")?.contextSize).toBe(128_000)
    expect(openaiModels.find((m) => m.id === "gpt-6-astra")?.contextSize).toBe(500_000)
  })
})

describe("model catalog caching", () => {
  test("built-in lookup skips dynamic providers; concurrent catalog consumers share a build", async () => {
    const models = modelCollection()
    const load = vi.fn(() => [customModel({ id: "local" })])
    models.register({ id: "local", api: "mock", models: load })

    expect(await models.get("openai-codex/gpt-6.2-sol")).toBeDefined()
    expect(load).not.toHaveBeenCalled()

    const pending = models.catalog()
    expect(models.catalog()).toBe(pending)
    const [catalog, listed, providers] = await Promise.all([
      pending,
      models.list(),
      models.providers(),
    ])
    expect(listed.some((m) => m.id === "local/local")).toBe(true)
    expect(providers.some((provider) => provider.id === "local")).toBe(true)
    expect(models.catalog()).toBe(pending)
    expect(catalog.get("local/local")).toBeDefined()
    expect(load).toHaveBeenCalledOnce()
  })

  test("an invalidated catalog cannot replace a newer build", async () => {
    const models = modelCollection()
    const started = Promise.withResolvers<void>()
    const first = Promise.withResolvers<ModelInfo[]>()
    const load = vi.fn(() => [customModel({ id: "new" })] as ModelInfo[] | Promise<ModelInfo[]>)
    load.mockImplementationOnce(() => {
      started.resolve()
      return first.promise
    })
    models.register({ id: "local", api: "mock", models: load })

    const old = models.catalog()
    await started.promise
    models.refresh()
    const current = models.catalog()
    const newCatalog = await current
    expect(newCatalog.get("local/new")).toBeDefined()
    first.resolve([customModel({ id: "old" })])
    const oldCatalog = await old
    expect(oldCatalog.get("local/old")).toBeDefined()
    expect(models.catalog()).toBe(current)
    expect(load).toHaveBeenCalledTimes(2)
  })

  test("concurrent lookups both wait for a refreshed models.json before checking built-ins", async () => {
    const json = new JsonFile<ModelsJson, ModelsJson>("models.json", { default: {} })
    const started = Promise.withResolvers<void>()
    const refresh = Promise.withResolvers<typeof json>()
    const read = vi.spyOn(json, "refresh").mockImplementation(() => {
      started.resolve()
      return refresh.promise
    })
    const data = vi.fn((): ModelsJson => ({}))
    Object.defineProperty(json, "$", { configurable: true, get: data })
    const models = modelCollection({ json })
    const id = "openai-codex/gpt-6.2-sol"
    models.refresh()
    const first = models.get(id)
    await started.promise
    const second = models.get(id)
    expect(data).not.toHaveBeenCalled()

    data.mockReturnValue({
      "openai-codex": { models: [customModel({ id: "gpt-6.2-sol", name: "Custom" })] },
    })
    refresh.resolve(json)
    const results = await Promise.all([first, second])
    expect(results.map((m) => m?.name)).toEqual(["Custom", "Custom"])
    expect(read).toHaveBeenCalledOnce()
  })
})

describe("listModels", () => {
  test("includes custom models", async () => {
    const models = modelCollection()
    models.register(customProvider({ id: "mock-models-test/listed" }))
    const all = await models.list()
    const model = all.find((m) => m.id === "mock-models-test/listed")
    expect(model).toBeDefined()
  })
})
