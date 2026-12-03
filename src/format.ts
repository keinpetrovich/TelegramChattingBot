/** Telegram rejects messages longer than 4096 characters; stay a little under. */
export const MAX_CHUNK = 4000;

/** Splits a long reply into Telegram-sized pieces, preferring paragraph, line, then word breaks. */
export function splitMessage(text: string, limit = MAX_CHUNK): string[] {
  const chunks: string[] = [];
  let rest = text.trim();

  while (rest.length > limit) {
    const minCut = Math.floor(limit / 2);
    let cut = rest.lastIndexOf("\n\n", limit);
    if (cut < minCut) cut = rest.lastIndexOf("\n", limit);
    if (cut < minCut) cut = rest.lastIndexOf(" ", limit);
    if (cut < minCut) {
      cut = limit;
      // Don't split an emoji or other surrogate pair in half.
      const code = rest.charCodeAt(cut - 1);
      if (code >= 0xd800 && code <= 0xdbff) cut--;
    }
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }

  if (rest) chunks.push(rest);
  return chunks;
}
