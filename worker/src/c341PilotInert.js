function refused() {
  return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
}

// The first version exports the namespace class while it refuses every operation.
export class RateLimiter {
  fetch() { return refused(); }
}

export default { fetch: refused };
