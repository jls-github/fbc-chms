const RELOAD_KEY = "fbc:chunk-reload-at";

/**
 * Loads a lazily imported page. A tab opened before a deploy still references
 * the previous build's hashed chunks, which no longer exist on the server, so
 * the import fails. Reloading picks up the new index.html and its chunks.
 * Guarded so a chunk that is genuinely broken surfaces the error instead of
 * reloading forever.
 */
export function loadPage<T>(load: () => Promise<T>): Promise<T> {
  return load().catch((err: unknown) => {
    let lastReload = 0;
    try {
      lastReload = Number(sessionStorage.getItem(RELOAD_KEY)) || 0;
    } catch {
      // Storage unavailable: fall through and reload once anyway.
    }
    if (Date.now() - lastReload > 10_000) {
      try {
        sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
      } catch {
        // Ignore; worst case the next failure reloads again.
      }
      window.location.reload();
      return new Promise<T>(() => {});
    }
    throw err;
  });
}
