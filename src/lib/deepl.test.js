import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiKeyError } from "./apiErrors";
import {
  getDeepLEndpoint,
  shieldTokens,
  translateAllDeepL,
  translateSingleDeepL,
  unshieldTokens,
} from "./deepl";

const jsonResponse = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

const textResponse = (body, status, headers = {}) =>
  new Response(body, { status, headers });

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("deepl", () => {
  it("detects Free endpoint for :fx keys and Pro for standard keys", () => {
    expect(getDeepLEndpoint("abc:fx")).toBe("https://api-free.deepl.com/v2/translate");
    expect(getDeepLEndpoint("abc-pro-key")).toBe("https://api.deepl.com/v2/translate");
  });

  it("shields and unshields Minecraft tokens intact", () => {
    const original = "Diamond sword: §a%d damage!\\n<player>";
    const { shielded, tokenMap } = shieldTokens(original);

    expect(shielded).toBe('Diamond sword: <x id="0"/><x id="1"/> damage!<x id="2"/><x id="3"/>');

    // Simulate DeepL translating the surrounding text:
    const mockTranslated =
      'Алмазний меч: <x id="0"/><x id="1"/> шкоди!<x id="2"/><x id="3"/>';
    const restored = unshieldTokens(mockTranslated, tokenMap);

    expect(restored).toBe("Алмазний меч: §a%d шкоди!\\n<player>");
  });

  it("escapes ampersands so DeepL's XML parser accepts them", () => {
    const original = "Hold the default &o tilde &r key & mine <fast>";
    const { shielded, tokenMap } = shieldTokens(original);

    expect(shielded).not.toMatch(/&(?!amp;|lt;|gt;)/);

    const mockTranslated = shielded.replace("Hold the default", "Утримуйте");
    expect(unshieldTokens(mockTranslated, tokenMap)).toBe(
      "Утримуйте &o tilde &r key & mine <fast>"
    );
  });

  it("keeps a translated word that DeepL wrapped inside a placeholder tag", () => {
    const { tokenMap } = shieldTokens("§aSpeed Boost");
    const mockTranslated = '<x id="0">Прискорення</x> &amp; швидкості';
    expect(unshieldTokens(mockTranslated, tokenMap)).toBe("§aПрискорення & швидкості");
  });

  it("unshields multiline wrapped tags without leaking XML", () => {
    const { tokenMap } = shieldTokens("§aLine one");
    const mockTranslated = '<x id="0">Рядок\nодин</x>';
    expect(unshieldTokens(mockTranslated, tokenMap)).toBe("§aРядок\nодин");
  });

  it("sends source_lang EN and glossary context when provided", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      jsonResponse({ translations: [{ text: "Мана" }] })
    );

    await translateSingleDeepL("Mana", {
      deeplApiKey: "key:fx",
      glossary: "Mana = Мана\n# ignored",
    });

    const singlePayload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(singlePayload.source_lang).toBe("EN");
    expect(singlePayload.context).toContain("Mana = Мана");

    await translateAllDeepL(
      [{ key: "a", original: "Mana" }],
      { deeplApiKey: "key:fx", glossary: "" }
    );
    const batchPayload = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(batchPayload.source_lang).toBe("EN");
    expect(batchPayload.context).toBeUndefined();
  });

  it("translates CORS TypeError into a Ukrainian error message", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(
      translateAllDeepL([{ key: "a", original: "Hello" }], { deeplApiKey: "key:fx" })
    ).rejects.toThrow(/CORS/);
  });

  it("aborts remaining batches immediately on 403 ApiKeyError and 456 quota exceeded", async () => {
    const entries = [
      { key: "a", original: "A" },
      { key: "b", original: "B" },
      { key: "c", original: "C" },
    ];

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => textResponse("Unauthorized", 403));

    await expect(
      translateAllDeepL(entries, { deeplApiKey: "bad:fx" }, { batchSize: 1 })
    ).rejects.toBeInstanceOf(ApiKeyError);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => textResponse("Quota exceeded", 456));

    await expect(
      translateAllDeepL(entries, { deeplApiKey: "key:fx" }, { batchSize: 1 })
    ).rejects.toThrow(/456/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries 429/5xx honoring Retry-After and cancels immediately on abort", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(textResponse("Too many", 429, { "Retry-After": "1" }))
      .mockResolvedValueOnce(textResponse("Server error", 502))
      .mockResolvedValueOnce(jsonResponse({ translations: [{ text: "Готово" }] }));

    const promise = translateAllDeepL(
      [{ key: "a", original: "Done" }],
      { deeplApiKey: "key:fx" }
    );
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(2000);
    await expect(promise).resolves.toEqual({ succeeded: 1, failed: 0, hadErrors: false });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const controller = new AbortController();
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(textResponse("Busy", 503, { "Retry-After": "30" }));
    const abortedPromise = translateAllDeepL(
      [{ key: "a", original: "Done" }],
      { deeplApiKey: "key:fx" },
      { signal: controller.signal }
    );
    const assertion = expect(abortedPromise).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();
    await assertion;
  });

  it("splits batches under 100 KiB UTF-8 JSON byte budget", async () => {
    const chunk = "é".repeat(26_000); // ~52 KB UTF-8 per entry, so 2 exceed 100 KiB
    const entries = [
      { key: "k1", original: chunk },
      { key: "k2", original: chunk },
      { key: "k3", original: chunk },
    ];
    const encoder = new TextEncoder();
    const bodySizes = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, options) => {
      bodySizes.push(encoder.encode(options.body).byteLength);
      const parsed = JSON.parse(options.body);
      return jsonResponse({
        translations: parsed.text.map(() => ({ text: "ok" })),
      });
    });

    const summary = await translateAllDeepL(entries, { deeplApiKey: "key:fx" }, { batchSize: 30 });
    expect(summary).toEqual({ succeeded: 3, failed: 0, hadErrors: false });
    expect(bodySizes.length).toBe(3);
    for (const size of bodySizes) {
      expect(size).toBeLessThanOrEqual(100 * 1024);
    }
  });

  it("counts missing translations as failed and sets hadErrors", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ translations: [{ text: "Один" }] })
    );

    const summary = await translateAllDeepL(
      [
        { key: "a", original: "One" },
        { key: "b", original: "Two" },
      ],
      { deeplApiKey: "key:fx" }
    );
    expect(summary).toEqual({ succeeded: 1, failed: 1, hadErrors: true });
  });
});
