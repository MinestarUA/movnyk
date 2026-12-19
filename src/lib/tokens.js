// Tokenizer for Minecraft localization strings.
// Identifies Minecraft formatting codes (§a, &c), escape sequences (\n, \t)
// and format specifiers/placeholders (%s, %1$s, {0}, {name}, etc.) so they can
// be visually distinguished, guarded, and inserted into translations with 1 click.
// Mod-specific markup (Patchouli, Malum, ...) comes from syntax extensions, see
// ./syntaxExtensions; a compiled "syntax" is the core grammar plus the active ones.

// Core alternatives:
// 1. Minecraft color/format code chains: §[0-9a-fk-orA-FK-OR] or &[0-9a-fk-orA-FK-OR]
//    (ignoring & inside alphanumeric words like R&D, Q&A, D&D, R&D&D while
//    keeping chained codes like &a&lBold and §6&lTitle split into 2-char tokens)
// 2. Escape sequences: \n, \r, \t, \\, \"
// 3. Positional printf specifiers: %1$s, %1$.2f, %1$+d, %2$02d, etc.
// 4. Literal percent: %%
// 5. Standard printf specifiers: %s, %d, %f, %.2f, %10s, etc. The space flag
//    and digit-prefixed % are omitted so "35% Fall", "50%OFF", "10%HP" stay text.
// 6. Named/indexed braces: {0}, {1}, {name}, {{name}}
// 7. Percent variables: %variable%, %(key)s
// 8. Bracketed placeholders: <player>, [count]
const MC_CODE_CHAIN = /^(?:(?:§|&)[0-9a-fk-orA-FK-OR])+$/;

const CORE_PATTERN =
  /(?:§[0-9a-fk-orA-FK-OR](?:(?:§|&)[0-9a-fk-orA-FK-OR])*)|(?:(?<![A-Za-z0-9])&[0-9a-fk-orA-FK-OR](?:(?:§|&)[0-9a-fk-orA-FK-OR])*)|(?:\\[nrt\\"])|(?:%[0-9]+\$[-+0#,]*\d*(?:\.\d+)?[sdfFeEgGxXoaAbBhHcCn])|(?:%%)|(?:(?<!\d)%[-+0#,]*\d*(?:\.\d+)?[sdfFeEgGxXoaAbBhHcCn])|(?:\{\{\s*[\w.-]+\s*\}\})|(?:\{[\w.-]+\})|(?:%\([\w.-]+\)[a-zA-Z])|(?:%[\w.-]+%)|(?:<[\w.-]+>)|(?:\[[\w.-]+\])/
    .source;

export const classifyToken = (token) => {
  if (/^(?:§|&)[0-9a-fk-orA-FK-OR]$/.test(token)) {
    return "mc-code";
  }
  if (/^\\[nrt\\"]$/.test(token)) {
    return "escape";
  }
  return "placeholder";
};

// Extension alternatives come first so that, at the same start index, a
// mod's token wins over a core one ("[Label](entry://...)" is a link part, not
// a "[x]" placeholder). The leftmost match still wins overall, which keeps
// "%1$s" a printf specifier rather than Malum's "$s".
// Extension patterns may only use non-capturing groups: group N identifies
// extension N.
export const compileSyntax = (extensions) => {
  const groups = extensions.map((extension) => `(${extension.pattern})`);
  return {
    extensions,
    byId: Object.fromEntries(extensions.map((extension) => [extension.id, extension])),
    regex: new RegExp([...groups, CORE_PATTERN].join("|"), "gu"),
  };
};

export const CORE_SYNTAX = compileSyntax([]);

const tokenOf = (match, syntax) => {
  const groupIndex = syntax.extensions.findIndex((_, i) => match[i + 1] !== undefined);
  if (groupIndex === -1) return { type: classifyToken(match[0]), value: match[0] };
  return { type: "syntax-code", syntax: syntax.extensions[groupIndex].id, value: match[0] };
};

// Splits a string into text chunks and token objects.
// Returns: Array<{ type: 'text' | 'mc-code' | 'escape' | 'placeholder' | 'syntax-code', value: string, syntax?: string }>
// where `syntax` is the id of the extension that owns a 'syntax-code' token.
export const tokenizeString = (text, syntax = CORE_SYNTAX) => {
  if (!text) return [];
  const str = String(text);
  const result = [];
  let lastIndex = 0;

  for (const match of str.matchAll(syntax.regex)) {
    if (match.index > lastIndex) {
      result.push({ type: "text", value: str.slice(lastIndex, match.index) });
    }
    const token = tokenOf(match, syntax);
    if (token.type !== "syntax-code" && token.value.length > 2 && MC_CODE_CHAIN.test(token.value)) {
      for (let i = 0; i < token.value.length; i += 2) {
        result.push({ type: "mc-code", value: token.value.slice(i, i + 2) });
      }
    } else {
      result.push(token);
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < str.length) {
    result.push({ type: "text", value: str.slice(lastIndex) });
  }

  return result;
};

// Extracts unique non-text tokens from a string in order of appearance.
export const extractTokens = (text, syntax = CORE_SYNTAX) => {
  const tokens = tokenizeString(text, syntax).filter((t) => t.type !== "text");
  const unique = [];
  const seen = new Set();
  for (const t of tokens) {
    if (!seen.has(t.value)) {
      seen.add(t.value);
      unique.push(t);
    }
  }
  return unique;
};
