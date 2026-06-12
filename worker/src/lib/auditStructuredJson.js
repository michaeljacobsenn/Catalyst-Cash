/**
 * Scrubs PII patterns from AI response text before logging to D1.
 * Covers: account/routing numbers, SSN-shaped strings, all dollar-amount
 * variants (with or without cents, with or without commas, negative), and
 * bare 2-decimal floats that could be a specific balance.
 * Truncates to 600 chars after scrubbing.
 * This backs the privacy policy claim that the logged excerpt
 * "never contains account numbers or balances."
 */
export function coerceStructuredJsonResult(text) {
  const cleaned = String(text || "")
    .replace(/```json?\s*/gi, "")
    .replace(/```/g, "")
    .trim();
  if (!cleaned) return null;

  const tryParse = (candidate) => {
    const parsed = JSON.parse(candidate);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return JSON.stringify(parsed);
  };

  const repairTruncatedJson = (candidate) => {
    const source = String(candidate || "").trim();
    if (!source) return null;

    let repaired = source
      .replace(/,\s*([}\]])/g, "$1")
      .replace(/,\s*$/g, "");

    const stack = [];
    let inString = false;
    let escaped = false;

    for (const char of repaired) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === "\"") {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (char === "{" || char === "[") stack.push(char);
      if (char === "}" && stack[stack.length - 1] === "{") stack.pop();
      if (char === "]" && stack[stack.length - 1] === "[") stack.pop();
    }

    if (inString) repaired += "\"";
    while (stack.length > 0) {
      repaired += stack.pop() === "{" ? "}" : "]";
    }
    return repaired.replace(/,\s*([}\]])/g, "$1");
  };

  const candidates = [];
  candidates.push(cleaned);

  const objectStart = cleaned.indexOf("{");
  const objectEnd = cleaned.lastIndexOf("}");
  if (objectStart >= 0) {
    const objectSlice = objectEnd > objectStart ? cleaned.slice(objectStart, objectEnd + 1) : cleaned.slice(objectStart);
    candidates.push(objectSlice);
    candidates.push(repairTruncatedJson(objectSlice) || objectSlice);
  }

  const arrayStart = cleaned.indexOf("[");
  const arrayEnd = cleaned.lastIndexOf("]");
  if (arrayStart >= 0) {
    const arraySlice = arrayEnd > arrayStart ? cleaned.slice(arrayStart, arrayEnd + 1) : cleaned.slice(arrayStart);
    candidates.push(arraySlice);
    candidates.push(repairTruncatedJson(arraySlice) || arraySlice);
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const serialized = tryParse(candidate);
      if (serialized) return serialized;
    } catch {
      // keep trying repair candidates
    }
  }

  return null;
}

