const EXTENSIONS = [".js", ".mjs", ".ts"];

function isLocalSpecifier(specifier) {
  return specifier.startsWith(".") || specifier.startsWith("/");
}

// Extensionless local imports: try appending each known extension.
function shouldTryExtension(specifier) {
  if (!isLocalSpecifier(specifier)) return false;
  return !/\.[a-z0-9]+$/i.test(specifier);
}

// TS-ESM convention: local imports are written with a `.js` suffix but the file
// on disk is `.ts`/`.tsx` (e.g. `import x from "../demoReset.js"` → `demoReset.ts`).
// When the literal specifier fails, return the source-file candidates to retry.
function rewriteCandidates(specifier) {
  if (!isLocalSpecifier(specifier)) return [];
  if (/\.(js|mjs|cjs)$/i.test(specifier)) {
    const base = specifier.replace(/\.(js|mjs|cjs)$/i, "");
    return [`${base}.ts`, `${base}.tsx`];
  }
  return [];
}

export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if (error?.code !== "ERR_MODULE_NOT_FOUND") {
      throw error;
    }
  }

  // Only reached after the literal specifier failed to resolve.
  const candidates = shouldTryExtension(specifier)
    ? EXTENSIONS.map((extension) => `${specifier}${extension}`)
    : rewriteCandidates(specifier);

  for (const candidate of candidates) {
    try {
      return await nextResolve(candidate, context);
    } catch (candidateError) {
      if (candidateError?.code !== "ERR_MODULE_NOT_FOUND") {
        throw candidateError;
      }
    }
  }

  return nextResolve(specifier, context);
}
