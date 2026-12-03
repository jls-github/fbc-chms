/**
 * Song lengths from Loop Community. A Loop page (a song or a multitrack) embeds
 * each recording's audio length as `"duration":"367.1"` (seconds), preceded by
 * that recording's `"slug"`. A song page lists several artists' recordings, so
 * we pick the one whose slug matches the link (same song, same artist), then the
 * same song by anyone.
 */

const DURATION = /"duration":"(\d+(?:\.\d+)?)"/g;
const SLUG = /"slug":"([^"]+)"/g;

/** "o-holy-night-by-the-worship-initiative-1863" → name "o-holy-night", artist "the-worship-initiative". */
function splitSlug(slug: string) {
  const base = slug.replace(/-\d+$/, "");
  const at = base.lastIndexOf("-by-");
  return at < 0 ? { name: base, artist: "" } : { name: base.slice(0, at), artist: base.slice(at + 4) };
}

export function slugFromLoopUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (!/(^|\.)loopcommunity\.com$/.test(u.hostname)) return null;
    // /songs/<slug> or /multitracks/<slug>, maybe after a locale (/en-us/…).
    const parts = u.pathname.split("/").filter(Boolean);
    const at = parts.findIndex((p) => p === "songs" || p === "multitracks");
    return at >= 0 && parts[at + 1] ? decodeURIComponent(parts[at + 1]!) : null;
  } catch {
    return null;
  }
}

/** The length in whole seconds of the recording this Loop link points at, or null. */
export function parseLoopDuration(html: string, url: string): number | null {
  const slug = slugFromLoopUrl(url);
  if (!slug) return null;
  const slugs = [...html.matchAll(SLUG)].map((m) => ({ at: m.index!, slug: m[1]! }));
  const tracks: { slug: string; seconds: number }[] = [];
  for (const m of html.matchAll(DURATION)) {
    let owner: string | undefined;
    for (const s of slugs) {
      if (s.at > m.index!) break;
      owner = s.slug;
    }
    const seconds = Number(m[1]);
    if (owner && seconds > 0) tracks.push({ slug: owner, seconds: Math.round(seconds) });
  }
  const want = splitSlug(slug);
  const pick =
    tracks.find((t) => t.slug === slug) ??
    tracks.find((t) => {
      const got = splitSlug(t.slug);
      return got.name === want.name && got.artist === want.artist;
    }) ??
    tracks.find((t) => splitSlug(t.slug).name === want.name);
  return pick?.seconds ?? null;
}

export type LoopLength = (url: string) => Promise<number | null>;

/** Fetches a Loop page and reads the song's length. Never throws: a failed lookup is just null. */
export const fetchLoopLength: LoopLength = async (url) => {
  if (!slugFromLoopUrl(url)) return null;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; FBC-ChMS song lengths)", Accept: "text/html" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    return parseLoopDuration(await res.text(), res.url || url);
  } catch {
    return null;
  }
};

/** Minutes to plan for a song: its length rounded up to the next whole minute. */
export const songMinutes = (seconds: number | null | undefined) => (seconds && seconds > 0 ? Math.ceil(seconds / 60) : null);
