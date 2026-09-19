// Private Node intake adapter: app JSON imports need an explicit import type.
// No transform, fallback value, generated evidence, or custody substitution.
export async function load(url, context, nextLoad) {
  return nextLoad(url, url.startsWith('file:') && url.endsWith('.json')
    ? { ...context, importAttributes: { ...context.importAttributes, type: 'json' } } : context);
}
