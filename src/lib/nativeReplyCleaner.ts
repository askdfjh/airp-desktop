const DROP_TAGS = new Set(["summary", "options", "comment", "think_nya", "report_nya"]);
const PASSTHROUGH_TAGS = new Set(["game"]);
const KNOWN_TAGS = new Set([...DROP_TAGS, ...PASSTHROUGH_TAGS]);

function tagPrefixSuffix(value: string, final: boolean): number {
  if (final || value.includes(">")) return 0;
  const lower = value.toLowerCase();
  for (let i = 1; i <= Math.min(lower.length, 40); i += 1) {
    const prefix = lower.slice(0, i);
    if ([...KNOWN_TAGS].some((tag) => `<${tag}`.startsWith(prefix) && `<${tag}`.length > prefix.length)) return value.length;
    if ([...KNOWN_TAGS].some((tag) => `</${tag}`.startsWith(prefix) && `</${tag}`.length > prefix.length)) return value.length;
  }
  return 0;
}

function closingPrefixSuffix(value: string, tag: string, final: boolean): number {
  if (final) return 0;
  const lower = value.toLowerCase();
  const closing = `</${tag}`;
  for (let i = 1; i <= Math.min(lower.length, closing.length + 8); i += 1) {
    if (closing.startsWith(lower.slice(-i))) return i;
  }
  return 0;
}

export interface NativeReplyCleaner {
  push(chunk: string): string;
  finish(): string;
  reset(): void;
}

export function createNativeReplyCleaner(): NativeReplyCleaner {
  let pending = "";
  let dropTag: string | null = null;

  const process = (final: boolean): string => {
    let output = "";
    while (pending) {
      if (dropTag) {
        const lower = pending.toLowerCase();
        const closeAt = lower.indexOf(`</${dropTag}`);
        if (closeAt < 0) {
          const keep = closingPrefixSuffix(pending, dropTag, final);
          if (keep > 0) pending = pending.slice(-keep);
          else pending = "";
          return output;
        }
        const closeEnd = pending.indexOf(">", closeAt);
        if (closeEnd < 0) {
          if (final) pending = "";
          else pending = pending.slice(closeAt);
          return output;
        }
        pending = pending.slice(closeEnd + 1);
        dropTag = null;
        continue;
      }

      const openAt = pending.indexOf("<");
      if (openAt < 0) {
        output += pending;
        pending = "";
        return output;
      }
      output += pending.slice(0, openAt);
      pending = pending.slice(openAt);
      const keep = tagPrefixSuffix(pending, final);
      if (keep > 0) return output;
      const closeAt = pending.indexOf(">");
      if (closeAt < 0) {
        if (final) {
          output += pending;
          pending = "";
        }
        return output;
      }
      const tagText = pending.slice(0, closeAt + 1);
      pending = pending.slice(closeAt + 1);
      const match = tagText.match(/^<\s*(\/?)\s*([a-zA-Z0-9_-]+)(?:\s[^>]*)?>$/);
      if (!match) {
        const nestedAt = tagText.indexOf("<", 1);
        if (nestedAt >= 0) {
          output += tagText.slice(0, nestedAt);
          pending = tagText.slice(nestedAt) + pending;
        } else {
          output += tagText;
        }
        continue;
      }
      const closing = match[1] === "/";
      const tag = match[2].toLowerCase();
      if (DROP_TAGS.has(tag)) {
        if (!closing) dropTag = tag;
        continue;
      }
      if (PASSTHROUGH_TAGS.has(tag)) continue;
      output += tagText;
    }
    return output;
  };

  return {
    push(chunk) {
      if (!chunk) return "";
      pending += chunk;
      return process(false);
    },
    finish() {
      const output = process(true);
      pending = "";
      dropTag = null;
      return output;
    },
    reset() {
      pending = "";
      dropTag = null;
    },
  };
}

export function normalizeNativeReply(content: string): string {
  const cleaner = createNativeReplyCleaner();
  return cleaner.push(content) + cleaner.finish();
}
