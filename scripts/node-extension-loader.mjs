const EXTENSIONS = [".js", ".mjs", ".ts"];

function shouldTryExtension(specifier) {
  if (!specifier.startsWith(".") && !specifier.startsWith("/")) return false;
  return !/\.[a-z0-9]+$/i.test(specifier);
}

export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if (error?.code !== "ERR_MODULE_NOT_FOUND" || !shouldTryExtension(specifier)) {
      throw error;
    }
  }

  for (const extension of EXTENSIONS) {
    try {
      return await nextResolve(`${specifier}${extension}`, context);
    } catch (candidateError) {
      if (candidateError?.code !== "ERR_MODULE_NOT_FOUND") {
        throw candidateError;
      }
    }
  }

  return nextResolve(specifier, context);
}
