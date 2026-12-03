import { createRoute } from "@hono/zod-openapi";
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { IdParam, Song, SongImportInput, SongImportResult, SongInput, SongListQuery, SongPatch, SongUse } from "@shared/schemas";
import type { Db } from "../db/client";
import { serviceItems, services, songs } from "../db/schema";
import { notFound } from "../lib/errors";
import type { LoopLength } from "../lib/loop";
import { authErrors, jsonBody, jsonContent, noContent, notFoundError, security, validationError } from "../lib/openapi";
import { createRouter } from "../lib/router";
import { serializeSong, songUsage } from "../lib/services";

const tags = ["Songs"];
const SongEnvelope = z.object({ song: Song });

async function load(db: Db, id: number) {
  const [row] = await db.select().from(songs).where(eq(songs.id, id));
  if (!row) throw notFound("Song");
  return serializeSong(row, (await songUsage(db, [id])).get(id));
}

const normalizeTitle = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");
const normalizeCcli = (c: string | null | undefined) => (c ? c.replace(/\D/g, "") || null : null);

/**
 * Adds or updates songs from a spreadsheet. A row matches an existing song by
 * CCLI number, then by title, so importing the same file twice changes nothing new.
 */
export async function importSongs(db: Db, input: z.output<typeof SongImportInput>) {
  const existing = await db.select({ id: songs.id, title: songs.title, ccliNumber: songs.ccliNumber }).from(songs);
  const byCcli = new Map(existing.filter((s) => s.ccliNumber).map((s) => [normalizeCcli(s.ccliNumber)!, s.id]));
  const byTitle = new Map(existing.map((s) => [normalizeTitle(s.title), s.id]));
  const result: z.infer<typeof SongImportResult> = { created: 0, updated: 0, rows: [] };

  const run = async (tx: Db) => {
    for (const row of input.rows) {
      const ccli = normalizeCcli(row.ccliNumber);
      const values = { ...row, ccliNumber: ccli };
      const match = (ccli && byCcli.get(ccli)) || byTitle.get(normalizeTitle(row.title));
      if (match) {
        result.updated++;
        result.rows.push({ title: row.title, action: "update", songId: match > 0 ? match : null });
        if (!input.dryRun) {
          // Only fill in what the spreadsheet has; never blank out what's already here.
          // The title stays as it is here (the spreadsheet may spell it differently).
          const patch = Object.fromEntries(
            Object.entries(values).filter(([k, v]) => k !== "title" && v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0)),
          );
          if (Object.keys(patch).length) await tx.update(songs).set(patch).where(eq(songs.id, match));
        }
      } else {
        result.created++;
        let songId: number | null = null;
        if (!input.dryRun) {
          const [created] = await tx.insert(songs).values(values).returning({ id: songs.id });
          songId = created!.id;
        }
        result.rows.push({ title: row.title, action: "create", songId });
        // Duplicates within the file count once.
        const key = songId ?? -result.rows.length;
        byTitle.set(normalizeTitle(row.title), key);
        if (ccli) byCcli.set(ccli, key);
      }
    }
  };
  if (input.dryRun) await run(db);
  else await db.transaction((tx) => run(tx as unknown as Db));
  return result;
}

/**
 * Reads lengths from Loop for songs with a Loop link: those missing one, or all
 * of them with `all`. One page at a time, to go easy on Loop. Returns how many
 * songs got a length.
 */
export async function fillSongLengths(db: Db, lookup: LoopLength, opts: { ids?: number[]; all?: boolean } = {}) {
  if (opts.ids && opts.ids.length === 0) return 0;
  const rows = await db
    .select({ id: songs.id, loopUrl: songs.loopUrl })
    .from(songs)
    .where(and(isNotNull(songs.loopUrl), opts.all ? undefined : isNull(songs.durationSeconds), opts.ids ? inArray(songs.id, opts.ids) : undefined));
  let filled = 0;
  for (const row of rows) {
    const seconds = await lookup(row.loopUrl!);
    if (seconds) {
      await db.update(songs).set({ durationSeconds: seconds }).where(eq(songs.id, row.id));
      filled++;
    }
  }
  return filled;
}

/** Looks up a length for a song whose Loop link was just set, unless a length was given. */
async function lengthFromLoop(lookup: LoopLength | undefined, input: { loopUrl?: string | null; durationSeconds?: number | null }) {
  if (!lookup || !input.loopUrl || input.durationSeconds != null) return undefined;
  return (await lookup(input.loopUrl)) ?? undefined;
}

export const songRoutes = createRouter()
  .openapi(
    createRoute({
      method: "get",
      path: "/songs",
      tags,
      summary: "Search the song library",
      security,
      request: { query: SongListQuery },
      responses: { 200: jsonContent(z.object({ songs: z.array(Song) })), ...authErrors },
    }),
    async (c) => {
      const { q, archived } = c.req.valid("query");
      const { db } = c.var.deps;
      const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
      const rows = await db
        .select()
        .from(songs)
        .where(
          and(
            archived === "all" ? undefined : eq(songs.archived, archived === "true"),
            like ? or(ilike(songs.title, like), ilike(songs.author, like), ilike(songs.ccliNumber, like), sql`array_to_string(${songs.themes}, ' ') ilike ${like}`) : undefined,
          ),
        )
        .orderBy(asc(sql`lower(${songs.title})`));
      const usage = await songUsage(db);
      return c.json({ songs: rows.map((s) => serializeSong(s, usage.get(s.id))) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/songs",
      tags,
      summary: "Add a song",
      security,
      request: jsonBody(SongInput),
      responses: { 201: jsonContent(SongEnvelope, "Created"), ...authErrors, ...validationError },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const durationSeconds = (await lengthFromLoop(c.var.deps.loopLength, input)) ?? input.durationSeconds ?? null;
      const [row] = await c.var.deps.db
        .insert(songs)
        .values({ ...input, durationSeconds, ccliNumber: normalizeCcli(input.ccliNumber) })
        .returning({ id: songs.id });
      return c.json({ song: await load(c.var.deps.db, row!.id) }, 201);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/songs/import",
      tags,
      summary: "Import songs from a spreadsheet",
      description: "Rows match existing songs by CCLI number, then title. With dryRun (the default) nothing is saved.",
      security,
      request: jsonBody(SongImportInput),
      responses: { 200: jsonContent(SongImportResult), ...authErrors, ...validationError },
    }),
    async (c) => {
      const { db, loopLength } = c.var.deps;
      const input = c.req.valid("json");
      const result = await importSongs(db, input);
      // Lengths come from Loop one page at a time, so they fill in after the response.
      if (!input.dryRun && loopLength) {
        const ids = result.rows.flatMap((r) => (r.songId ? [r.songId] : []));
        void fillSongLengths(db, loopLength, { ids }).catch((err) => console.error("Song lengths from Loop failed", err));
      }
      return c.json(result, 200);
    },
  )
  .openapi(
    createRoute({
      method: "get",
      path: "/songs/{id}",
      tags,
      summary: "Get a song and the services that used it",
      security,
      request: { params: IdParam },
      responses: { 200: jsonContent(z.object({ song: Song, uses: z.array(SongUse) })), ...authErrors, ...notFoundError },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { db } = c.var.deps;
      const song = await load(db, id);
      const uses = await db
        .select({ serviceId: services.id, date: services.date, title: services.title, key: serviceItems.songKey })
        .from(serviceItems)
        .innerJoin(services, eq(services.id, serviceItems.serviceId))
        .where(eq(serviceItems.songId, id))
        .orderBy(desc(services.date))
        .limit(100);
      return c.json({ song, uses }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "patch",
      path: "/songs/{id}",
      tags,
      summary: "Update a song",
      security,
      request: { params: IdParam, ...jsonBody(SongPatch) },
      responses: { 200: jsonContent(SongEnvelope), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const input = c.req.valid("json");
      const { db } = c.var.deps;
      if (Object.keys(input).length) {
        const values = "ccliNumber" in input ? { ...input, ccliNumber: normalizeCcli(input.ccliNumber) } : { ...input };
        // A new Loop link brings its length along (unless a length was given too).
        if (input.loopUrl && !("durationSeconds" in input)) {
          const [current] = await db.select({ loopUrl: songs.loopUrl }).from(songs).where(eq(songs.id, id));
          if (current && current.loopUrl !== input.loopUrl) {
            const seconds = await lengthFromLoop(c.var.deps.loopLength, input);
            if (seconds) values.durationSeconds = seconds;
          }
        }
        const updated = await db.update(songs).set(values).where(eq(songs.id, id)).returning({ id: songs.id });
        if (updated.length === 0) throw notFound("Song");
      }
      return c.json({ song: await load(db, id) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "delete",
      path: "/songs/{id}",
      tags,
      summary: "Delete a song",
      description: "Services that used it keep the song's title; consider archiving instead to keep its history.",
      security,
      request: { params: IdParam },
      responses: { ...noContent, ...authErrors, ...notFoundError },
    }),
    async (c) => {
      const deleted = await c.var.deps.db.delete(songs).where(eq(songs.id, c.req.valid("param").id)).returning({ id: songs.id });
      if (deleted.length === 0) throw notFound("Song");
      return c.body(null, 204);
    },
  );
