import { describe, expect, it } from "vitest";
import { classifyToken, extractTokens, tokenizeString } from "./tokens";

describe("tokens", () => {
  it("classifies token types correctly", () => {
    expect(classifyToken("§a")).toBe("mc-code");
    expect(classifyToken("&e")).toBe("mc-code");
    expect(classifyToken("\\n")).toBe("escape");
    expect(classifyToken("%s")).toBe("placeholder");
    expect(classifyToken("{0}")).toBe("placeholder");
    expect(classifyToken("{player}")).toBe("placeholder");
    expect(classifyToken("%1$s")).toBe("placeholder");
  });

  it("tokenizes mixed strings preserving text segments", () => {
    const input = "§aFound &e%d diamonds in {location}\\nNext!";
    const tokens = tokenizeString(input);

    expect(tokens).toEqual([
      { type: "mc-code", value: "§a" },
      { type: "text", value: "Found " },
      { type: "mc-code", value: "&e" },
      { type: "placeholder", value: "%d" },
      { type: "text", value: " diamonds in " },
      { type: "placeholder", value: "{location}" },
      { type: "escape", value: "\\n" },
      { type: "text", value: "Next!" },
    ]);
  });

  it("extracts unique non-text tokens", () => {
    const input = "§aLevel §a%d / %d\\n\\n§r";
    const unique = extractTokens(input);

    expect(unique.map((t) => t.value)).toEqual(["§a", "%d", "\\n", "§r"]);
  });

  it("handles empty or plain strings", () => {
    expect(tokenizeString("")).toEqual([]);
    expect(tokenizeString("Hello world")).toEqual([
      { type: "text", value: "Hello world" },
    ]);
    expect(extractTokens("Hello world")).toEqual([]);
  });

  it("does not treat a percent sign followed by a space and word as a specifier", () => {
    expect(extractTokens("-35% Fall Damage, 50% speed")).toEqual([]);
  });

  it("matches Java positional printf specifiers with flags, width, and precision", () => {
    expect(extractTokens("%1$.2f %1$+d %2$02d %1$-10s %1$#x").map((t) => t.value)).toEqual([
      "%1$.2f",
      "%1$+d",
      "%2$02d",
      "%1$-10s",
      "%1$#x",
    ]);
  });

  it("does not treat percent-unit text like 50%OFF or 10%HP as printf specifiers", () => {
    expect(extractTokens("50%OFF 10%HP 25%off")).toEqual([]);
    expect(extractTokens("100%% ready %dHP").map((t) => t.value)).toEqual(["%%", "%d"]);
  });

  it("ignores & inside alphanumeric words while keeping standalone & and § codes", () => {
    expect(extractTokens("R&D Q&A D&D R&D&D R&D&D&C")).toEqual([]);
    expect(extractTokens("&aText §aText &lBold").map((t) => t.value)).toEqual(["&a", "§a", "&l"]);
  });

  it("splits chained Minecraft formatting codes into individual 2-char tokens", () => {
    expect(tokenizeString("&a&lBold §6&lTitle A§6&lB")).toEqual([
      { type: "mc-code", value: "&a" },
      { type: "mc-code", value: "&l" },
      { type: "text", value: "Bold " },
      { type: "mc-code", value: "§6" },
      { type: "mc-code", value: "&l" },
      { type: "text", value: "Title A" },
      { type: "mc-code", value: "§6" },
      { type: "mc-code", value: "&l" },
      { type: "text", value: "B" },
    ]);
  });

  it("tokenizes repeatedly without mutating shared regex state", () => {
    const first = extractTokens("§a%s").map((t) => t.value);
    const second = extractTokens("§b%d").map((t) => t.value);
    expect(first).toEqual(["§a", "%s"]);
    expect(second).toEqual(["§b", "%d"]);
  });
});
