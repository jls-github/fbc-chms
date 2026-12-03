/** Minimal RFC 4180 CSV parsing (quoted fields, escaped quotes, CRLF), plus song-spreadsheet column mapping. */

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  // Spreadsheets saved as tab-separated text work too.
  const firstLine = src.slice(0, src.indexOf("\n") === -1 ? undefined : src.indexOf("\n"));
  const sep = (firstLine.match(/\t/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? "\t" : ",";
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export const SONG_FIELDS = ["title", "author", "ccliNumber", "defaultKey", "bpm", "themes", "chartUrl", "lyricsUrl", "youtubeUrl", "loopUrl", "notes"] as const;
export type SongField = (typeof SONG_FIELDS)[number];

export const SONG_FIELD_LABELS: Record<SongField, string> = {
  title: "Title",
  author: "Author",
  ccliNumber: "CCLI #",
  defaultKey: "Key",
  bpm: "BPM",
  themes: "Themes",
  chartUrl: "Chord chart link",
  lyricsUrl: "Lyrics link",
  youtubeUrl: "YouTube link",
  loopUrl: "Loop Community link",
  notes: "Notes",
};

const GUESSES: [SongField, RegExp][] = [
  ["ccliNumber", /ccli|song ?(id|#|number)/],
  ["title", /^(song )?(title|name)$|^song$/],
  ["author", /author|artist|writer|composer/],
  ["defaultKey", /^(default |original |our )?key$/],
  ["bpm", /bpm|tempo/],
  ["themes", /theme|tag|topic|categor/],
  ["loopUrl", /loop/],
  ["chartUrl", /chart|chord|sheet/],
  ["lyricsUrl", /lyric/],
  ["youtubeUrl", /youtube|video|listen|reference/],
  ["notes", /note|comment/],
];

/** Picks a song field for each spreadsheet column from its header, or null to ignore it. */
export function guessSongColumns(headers: string[]): (SongField | null)[] {
  const taken = new Set<SongField>();
  return headers.map((h) => {
    const name = h.trim().toLowerCase();
    const hit = GUESSES.find(([field, re]) => !taken.has(field) && re.test(name));
    if (!hit) return null;
    taken.add(hit[0]);
    return hit[0];
  });
}

export type SongRow = {
  title: string;
  author: string | null;
  ccliNumber: string | null;
  defaultKey: string | null;
  bpm: number | null;
  themes: string[];
  chartUrl: string | null;
  lyricsUrl: string | null;
  youtubeUrl: string | null;
  loopUrl: string | null;
  notes: string | null;
};

const asUrl = (v: string) => (/^https?:\/\/\S+$/i.test(v) ? v : null);

/** Turns spreadsheet rows (without the header) into songs, skipping rows with no title. */
export function songRowsFromTable(rows: string[][], columns: (SongField | null)[]): SongRow[] {
  return rows
    .map((cells) => {
      const get = (f: SongField) => {
        const i = columns.indexOf(f);
        return i === -1 ? "" : (cells[i] ?? "").trim();
      };
      const bpm = Number.parseInt(get("bpm"), 10);
      return {
        title: get("title").slice(0, 255),
        author: get("author").slice(0, 255) || null,
        ccliNumber: get("ccliNumber").replace(/\D/g, "").slice(0, 20) || null,
        defaultKey: get("defaultKey").slice(0, 20) || null,
        bpm: bpm >= 20 && bpm <= 300 ? bpm : null,
        themes: get("themes")
          .split(/[;,|]/)
          .map((t) => t.trim().slice(0, 50))
          .filter(Boolean)
          .slice(0, 20),
        chartUrl: asUrl(get("chartUrl")),
        lyricsUrl: asUrl(get("lyricsUrl")),
        youtubeUrl: asUrl(get("youtubeUrl")),
        loopUrl: asUrl(get("loopUrl")),
        notes: get("notes").slice(0, 5000) || null,
      };
    })
    .filter((r) => r.title);
}
