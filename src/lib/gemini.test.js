import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiKeyError } from "./apiErrors";
import {
  SYSTEM_PROMPT,
  fetchAvailableGeminiModels,
  systemPromptFor,
  testGeminiConnection,
  translateAll,
  translateSingleGemini,
} from "./gemini";
import { getSyntax } from "./syntaxExtensions";
import { CORE_SYNTAX } from "./tokens";

const jsonResponse = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

const textResponse = (body, status, headers = {}) =>
  new Response(body, { status, headers });

const candidateJson = (obj) => ({
  candidates: [
    {
      content: { parts: [{ text: JSON.stringify(obj) }] },
    },
  ],
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("systemPromptFor", () => {
  it("adds a rule per active extension and nothing without one", () => {
    expect(systemPromptFor(CORE_SYNTAX)).toBe(SYSTEM_PROMPT);
    const prompt = systemPromptFor(getSyntax(["malum", "create"]));
    expect(prompt).toContain(getSyntax(["malum"]).byId.malum.promptHint);
    expect(prompt).toContain(getSyntax(["create"]).byId.create.promptHint);
  });

  it("appends parsed glossary entries and ignores blank/comment-only glossaries", () => {
    expect(systemPromptFor(CORE_SYNTAX, "  \n# note")).toBe(SYSTEM_PROMPT);
    const prompt = systemPromptFor(CORE_SYNTAX, "# terms\nMana = Мана\nRift => Розлом");
    expect(prompt).toContain("Mana → Мана");
    expect(prompt).toContain("Rift → Розлом");
  });
});

describe("gemini API key header", () => {
  it("sends x-goog-api-key header instead of ?key= query param", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (new URL(url).pathname.endsWith("/models")) {
        return jsonResponse({ models: [{ name: "models/test", supportedGenerationMethods: ["generateContent"] }] });
      }
      return jsonResponse(candidateJson({ test_key: "Привіт", a: "А" }));
    });

    await fetchAvailableGeminiModels("secret-key");
    await testGeminiConnection("secret-key", "gemini-2.5-flash");
    await translateSingleGemini("Hello", { apiKey: "secret-key", model: "gemini-2.5-flash", glossary: "Mana = Мана" });
    await translateAll([{ key: "a", original: "A" }], { apiKey: "secret-key", model: "gemini-2.5-flash" });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    for (const [url, options] of fetchMock.mock.calls) {
      expect(String(url)).not.toContain("key=");
      expect(options.headers["x-goog-api-key"]).toBe("secret-key");
    }

    const singleBody = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(singleBody.system_instruction.parts[0].text).toContain("Mana → Мана");
  });
});

describe("translateSingleGemini", () => {
  it("retries 429/503 honoring Retry-After header", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(textResponse("rate limited", 429, { "Retry-After": "2" }))
      .mockResolvedValueOnce(jsonResponse(candidateJson({ test_key: "Готово" })));

    const promise = translateSingleGemini("Done", { apiKey: "k", model: "gemini-2.5-flash" });
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(promise).resolves.toBe("Готово");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("aborts immediately during retry backoff when AbortSignal fires", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      textResponse("busy", 503, { "Retry-After": "30" })
    );

    const promise = translateSingleGemini(
      "Hello",
      { apiKey: "k", model: "gemini-2.5-flash" },
      { signal: controller.signal }
    );
    const assertion = expect(promise).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();
    await assertion;
  });

  it("throws ApiKeyError on invalid key", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ error: { message: "API key not valid. Please pass a valid API key." } }, 400)
    );

    await expect(
      translateSingleGemini("Hello", { apiKey: "bad", model: "gemini-2.5-flash" })
    ).rejects.toBeInstanceOf(ApiKeyError);
  });

  it("reports blockReason, empty candidates, and invalid/non-object JSON in Ukrainian", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ promptFeedback: { blockReason: "SAFETY" } }))
      .mockResolvedValueOnce(jsonResponse({ candidates: [] }))
      .mockResolvedValueOnce(
        jsonResponse({ candidates: [{ content: { parts: [{ text: "not json" }] } }] })
      )
      .mockResolvedValueOnce(jsonResponse(candidateJson(["array"])));

    await expect(
      translateSingleGemini("x", { apiKey: "k", model: "gemini-2.5-flash" })
    ).rejects.toThrow(/заблокував.*SAFETY/);

    await expect(
      translateSingleGemini("x", { apiKey: "k", model: "gemini-2.5-flash" })
    ).rejects.toThrow(/варіантів відповіді/);

    await expect(
      translateSingleGemini("x", { apiKey: "k", model: "gemini-2.5-flash" })
    ).rejects.toThrow(/некоректний JSON/);

    await expect(
      translateSingleGemini("x", { apiKey: "k", model: "gemini-2.5-flash" })
    ).rejects.toThrow(/некоректну структуру JSON/);
  });
});

describe("translateAll", () => {
  it("aborts remaining batches immediately on ApiKeyError and 404", async () => {
    const entries = [
      { key: "a", original: "A" },
      { key: "b", original: "B" },
      { key: "c", original: "C" },
    ];

    const keyFailMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse({ error: { message: "Forbidden" } }, 403));

    await expect(
      translateAll(entries, { apiKey: "bad", model: "m" }, { batchSize: 1, concurrency: 1 })
    ).rejects.toBeInstanceOf(ApiKeyError);
    expect(keyFailMock).toHaveBeenCalledTimes(1);

    keyFailMock.mockReset();
    keyFailMock.mockImplementation(async () => jsonResponse({ error: { message: "Not found" } }, 404));

    await expect(
      translateAll(entries, { apiKey: "k", model: "missing" }, { batchSize: 1, concurrency: 1 })
    ).rejects.toThrow(/404/);
    expect(keyFailMock).toHaveBeenCalledTimes(1);
  });

  it("counts omitted or non-string keys as failed and sets hadErrors", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse(candidateJson({ a: "А", b: 42 }))
    );

    const summary = await translateAll(
      [
        { key: "a", original: "A" },
        { key: "b", original: "B" },
        { key: "c", original: "C" },
      ],
      { apiKey: "k", model: "gemini-2.5-flash" },
      { batchSize: 10, concurrency: 1 }
    );

    expect(summary).toEqual({ succeeded: 1, failed: 2, hadErrors: true });
  });

  it("caps Retry-After HTTP-date header at 30s and retries 503", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-01T00:00:00Z");
    vi.setSystemTime(now);
    const futureDate = new Date(now.getTime() + 120_000).toUTCString();

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(textResponse("unavailable", 503, { "Retry-After": futureDate }))
      .mockResolvedValueOnce(jsonResponse(candidateJson({ a: "А" })));

    const promise = translateAll(
      [{ key: "a", original: "A" }],
      { apiKey: "k", model: "gemini-2.5-flash" },
      { batchSize: 10, concurrency: 1 }
    );

    await vi.advanceTimersByTimeAsync(29_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(promise).resolves.toEqual({ succeeded: 1, failed: 0, hadErrors: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
