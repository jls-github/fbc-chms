import { Archive, ExternalLink, FileUp, Music, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { guessSongColumns, parseCsv, SONG_FIELD_LABELS, SONG_FIELDS, songRowsFromTable, type SongField } from "@shared/csv";
import type { Song, SongImportResult } from "@shared/schemas";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNotice,
  Field,
  Input,
  LoadingPage,
  Modal,
  PageHeader,
  Segmented,
  Select,
  Textarea,
  useConfirm,
  useToast,
} from "../components/ui";
import { errorMessage } from "../lib/api";
import { useForm } from "../lib/form";
import { formatDay, formatLength, parseLength, pluralize, sinceLabel } from "../lib/format";
import { useDeleteSong, useImportSongs, useSaveSong, useSong, useSongs } from "../lib/queries";

const link = "inline-flex items-center gap-1 text-[13px] font-medium text-brand-700 hover:underline dark:text-brand-300";

export function SongLinks({ song }: { song: Pick<Song, "chartUrl" | "lyricsUrl" | "youtubeUrl" | "loopUrl"> }) {
  const links = [
    ["Chart", song.chartUrl],
    ["Lyrics", song.lyricsUrl],
    ["Listen", song.youtubeUrl],
    ["Loop track", song.loopUrl],
  ].filter(([, url]) => url) as [string, string][];
  if (!links.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-3">
      {links.map(([label, url]) => (
        <a key={label} href={url} target="_blank" rel="noreferrer" className={link}>
          {label}
          <ExternalLink className="size-3" aria-hidden />
        </a>
      ))}
    </span>
  );
}

function SongDialog({ song, open, onClose }: { song?: Song; open: boolean; onClose: () => void }) {
  const save = useSaveSong(song?.id);
  const toast = useToast();
  const navigate = useNavigate();
  const form = useForm({
    title: song?.title ?? "",
    author: song?.author ?? "",
    ccliNumber: song?.ccliNumber ?? "",
    defaultKey: song?.defaultKey ?? "",
    bpm: song?.bpm ? String(song.bpm) : "",
    themes: song?.themes.join(", ") ?? "",
    chartUrl: song?.chartUrl ?? "",
    lyricsUrl: song?.lyricsUrl ?? "",
    youtubeUrl: song?.youtubeUrl ?? "",
    loopUrl: song?.loopUrl ?? "",
    length: formatLength(song?.durationSeconds),
    notes: song?.notes ?? "",
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void form.handle(async () => {
      const { themes, bpm, length, ...rest } = form.values;
      const seconds = parseLength(length);
      if (Number.isNaN(seconds)) throw new Error("Length should look like 4:35.");
      // Left blank (or untouched while the Loop link changed), the server reads it from Loop.
      const loopChanged = rest.loopUrl.trim() !== (song?.loopUrl ?? "");
      const keepLookup = seconds === null || (loopChanged && length === formatLength(song?.durationSeconds));
      const saved = await save.mutateAsync({
        ...rest,
        ...(keepLookup ? {} : { durationSeconds: seconds }),
        bpm: bpm ? Number(bpm) : null,
        themes: themes
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      });
      toast(song ? "Song saved" : `${saved.title} added`);
      onClose();
      if (!song) navigate(`/songs/${saved.id}`);
    });
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={song ? "Edit song" : "New song"}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="song-form" loading={save.isPending}>Save</Button>
        </>
      }
    >
      <form id="song-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-6">
        {form.formError && <p className="text-sm text-red-600 sm:col-span-6">{form.formError}</p>}
        <Field label="Title" htmlFor="title" error={form.errors.title} className="sm:col-span-4">
          <Input {...form.bind("title")} autoFocus />
        </Field>
        <Field label="Key" htmlFor="defaultKey" error={form.errors.defaultKey} hint="The key we usually sing it in" className="sm:col-span-2">
          <Input {...form.bind("defaultKey")} placeholder="G" />
        </Field>
        <Field label="Author" htmlFor="author" error={form.errors.author} className="sm:col-span-4">
          <Input {...form.bind("author")} />
        </Field>
        <Field label="CCLI #" htmlFor="ccliNumber" error={form.errors.ccliNumber} className="sm:col-span-2">
          <Input {...form.bind("ccliNumber")} inputMode="numeric" />
        </Field>
        <Field label="Themes" htmlFor="themes" error={form.errors.themes} hint="Comma separated, e.g. grace, Advent, communion" className="sm:col-span-4">
          <Input {...form.bind("themes")} />
        </Field>
        <Field label="BPM" htmlFor="bpm" error={form.errors.bpm} className="sm:col-span-2">
          <Input {...form.bind("bpm")} inputMode="numeric" />
        </Field>
        <Field label="Length" htmlFor="length" error={form.errors.length} hint="Filled in from the Loop link when left blank" className="sm:col-span-2">
          <Input {...form.bind("length")} placeholder="4:35" />
        </Field>
        <Field label="Chord chart link" htmlFor="chartUrl" error={form.errors.chartUrl} className="sm:col-span-6">
          <Input {...form.bind("chartUrl")} placeholder="https://" />
        </Field>
        <Field label="Lyrics link" htmlFor="lyricsUrl" error={form.errors.lyricsUrl} className="sm:col-span-3">
          <Input {...form.bind("lyricsUrl")} placeholder="https://" />
        </Field>
        <Field label="YouTube / reference recording" htmlFor="youtubeUrl" error={form.errors.youtubeUrl} className="sm:col-span-3">
          <Input {...form.bind("youtubeUrl")} placeholder="https://" />
        </Field>
        <Field label="Loop Community link" htmlFor="loopUrl" error={form.errors.loopUrl} hint="The multitrack we use" className="sm:col-span-6">
          <Input {...form.bind("loopUrl")} placeholder="https://loopcommunity.com/…" />
        </Field>
        <Field label="Notes" htmlFor="notes" error={form.errors.notes} className="sm:col-span-6">
          <Textarea {...form.bind("notes")} rows={3} placeholder="Arrangement notes, which verses we skip…" />
        </Field>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ import

function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [table, setTable] = useState<string[][] | null>(null);
  const [columns, setColumns] = useState<(SongField | null)[]>([]);
  const [preview, setPreview] = useState<SongImportResult | null>(null);
  const [pasted, setPasted] = useState("");
  const importer = useImportSongs();
  const toast = useToast();

  const load = (text: string) => {
    const parsed = parseCsv(text);
    if (parsed.length < 2) {
      toast("That file doesn't have a header row and at least one song.", "error");
      return;
    }
    setTable(parsed);
    setColumns(guessSongColumns(parsed[0]!));
    setPreview(null);
  };
  const rows = useMemo(() => (table ? songRowsFromTable(table.slice(1), columns) : []), [table, columns]);
  const close = () => {
    setTable(null);
    setPreview(null);
    setPasted("");
    onClose();
  };

  const run = (dryRun: boolean) =>
    importer.mutate(
      { rows, dryRun },
      {
        onSuccess: (r) => {
          if (dryRun) setPreview(r);
          else {
            toast(`Imported ${pluralize(r.created, "new song")}, updated ${r.updated}`);
            close();
          }
        },
        onError: (e) => toast(errorMessage(e), "error"),
      },
    );

  return (
    <Modal
      open={open}
      onClose={close}
      size="lg"
      title="Import songs"
      description="From a spreadsheet saved as CSV (File → Download → CSV in Google Sheets, or Save As → CSV in Excel). Songs already in the library are matched by CCLI number or title and updated, never duplicated."
      footer={
        table ? (
          <>
            <Button variant="ghost" onClick={() => setTable(null)}>Start over</Button>
            {preview ? (
              <Button variant="primary" loading={importer.isPending} onClick={() => run(false)}>
                Import {pluralize(rows.length, "song")}
              </Button>
            ) : (
              <Button variant="primary" disabled={!columns.includes("title") || rows.length === 0} loading={importer.isPending} onClick={() => run(true)}>
                Preview
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      {!table ? (
        <div className="space-y-4">
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-zinc-300 px-4 py-8 text-center hover:border-brand-400 dark:border-zinc-700">
            <FileUp className="size-6 text-zinc-400" aria-hidden />
            <span className="text-sm font-medium">Choose a CSV file</span>
            <input type="file" accept=".csv,.tsv,.txt,text/csv" className="sr-only" onChange={(e) => e.target.files?.[0]?.text().then(load)} />
          </label>
          <Field label="…or paste from your spreadsheet" htmlFor="paste">
            <Textarea id="paste" rows={5} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={"Title\tAuthor\tCCLI\tKey\nBe Thou My Vision\tTraditional\t30639\tD"} />
          </Field>
          <Button disabled={!pasted.trim()} onClick={() => load(pasted)}>Use pasted rows</Button>
        </div>
      ) : (
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-sm font-medium">Match your columns</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {table[0]!.map((header, i) => (
                <label key={i} className="flex items-center gap-2 text-sm">
                  <span className="w-36 truncate text-zinc-600 dark:text-zinc-400" title={header}>{header || `Column ${i + 1}`}</span>
                  <Select
                    aria-label={`Field for ${header}`}
                    value={columns[i] ?? ""}
                    onChange={(e) => {
                      const next = [...columns];
                      next[i] = (e.target.value || null) as SongField | null;
                      setColumns(next);
                      setPreview(null);
                    }}
                  >
                    <option value="">Ignore</option>
                    {SONG_FIELDS.map((f) => (
                      <option key={f} value={f}>{SONG_FIELD_LABELS[f]}</option>
                    ))}
                  </Select>
                </label>
              ))}
            </div>
            {!columns.includes("title") && <p className="mt-2 text-sm text-red-600">Pick which column has the song titles.</p>}
          </div>
          {preview && (
            <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-900 dark:bg-brand-500/10 dark:text-brand-100">
              {pluralize(preview.created, "new song")} will be added and {pluralize(preview.updated, "existing song")} updated.
            </p>
          )}
          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-800/50">
                <tr>
                  <th className="px-3 py-2 font-medium">Title</th>
                  <th className="px-3 py-2 font-medium">Author</th>
                  <th className="px-3 py-2 font-medium">Key</th>
                  <th className="px-3 py-2 font-medium">CCLI</th>
                  {preview && <th className="px-3 py-2 font-medium" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {rows.slice(0, 8).map((r, i) => (
                  <tr key={i}>
                    <td className="px-3 py-1.5">{r.title}</td>
                    <td className="px-3 py-1.5 text-zinc-500">{r.author}</td>
                    <td className="px-3 py-1.5">{r.defaultKey}</td>
                    <td className="px-3 py-1.5 tabular-nums">{r.ccliNumber}</td>
                    {preview && <td className="px-3 py-1.5"><Badge>{preview.rows[i]?.action === "update" ? "Update" : "New"}</Badge></td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 8 && <p className="border-t border-zinc-100 px-3 py-2 text-xs text-zinc-500 dark:border-zinc-800">and {rows.length - 8} more…</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------- pages

export function SongsPage() {
  const [q, setQ] = useState("");
  const [archived, setArchived] = useState<"false" | "true">("false");
  const { data: songs, isLoading, error } = useSongs({ q: q.trim() || undefined, archived });
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  return (
    <>
      <PageHeader
        title="Songs"
        description="The song library: keys, CCLI numbers, charts, and when we last sang each one"
        actions={
          <>
            <Button icon={<FileUp className="size-4" />} onClick={() => setImporting(true)}>Import</Button>
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>New song</Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-zinc-400" aria-hidden />
          <Input aria-label="Search songs" placeholder="Title, author, CCLI or theme" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Segmented
          label="Show"
          value={archived}
          onChange={setArchived}
          options={[
            { value: "false", label: "In use" },
            { value: "true", label: "Archived" },
          ]}
        />
      </div>
      {isLoading ? (
        <LoadingPage />
      ) : error || !songs ? (
        <ErrorNotice error={error} />
      ) : songs.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Music className="size-5" />}
            title={q ? "No songs match" : "No songs yet"}
            description={q ? undefined : "Import your song spreadsheet, or add songs one at a time."}
            action={!q && <Button icon={<FileUp className="size-4" />} onClick={() => setImporting(true)}>Import a spreadsheet</Button>}
          />
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-100 text-[13px] text-zinc-500 dark:border-zinc-800">
              <tr>
                <th className="px-5 py-2.5 font-medium">Song</th>
                <th className="px-3 py-2.5 font-medium">Key</th>
                <th className="hidden px-3 py-2.5 font-medium md:table-cell">CCLI #</th>
                <th className="px-3 py-2.5 font-medium">Last sung</th>
                <th className="hidden px-3 py-2.5 font-medium sm:table-cell" title="Services in the past 12 months">Past year</th>
                <th className="hidden px-5 py-2.5 font-medium lg:table-cell">Next</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {songs.map((s) => (
                <tr key={s.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                  <td className="px-5 py-2.5">
                    <Link to={`/songs/${s.id}`} className="font-medium text-zinc-900 hover:text-brand-700 dark:text-zinc-100 dark:hover:text-brand-300">
                      {s.title}
                    </Link>
                    {s.author && <span className="block text-xs text-zinc-500">{s.author}</span>}
                  </td>
                  <td className="px-3 py-2.5">{s.defaultKey}</td>
                  <td className="hidden px-3 py-2.5 text-zinc-500 tabular-nums md:table-cell">{s.ccliNumber}</td>
                  <td className="px-3 py-2.5 text-zinc-600 dark:text-zinc-400">{s.lastUsed ? sinceLabel(s.lastUsed) : <span className="text-zinc-400">Never</span>}</td>
                  <td className="hidden px-3 py-2.5 tabular-nums sm:table-cell">{s.timesUsed || ""}</td>
                  <td className="hidden px-5 py-2.5 text-zinc-600 lg:table-cell dark:text-zinc-400">{s.nextUse ? formatDay(s.nextUse, { month: "short", day: "numeric" }) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <SongDialog key={creating ? "new" : "closed"} open={creating} onClose={() => setCreating(false)} />
      <ImportDialog open={importing} onClose={() => setImporting(false)} />
    </>
  );
}

export function SongPage() {
  const id = Number(useParams().id);
  const { data, isLoading, error } = useSong(id);
  const save = useSaveSong(id);
  const del = useDeleteSong();
  const confirm = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  if (isLoading) return <LoadingPage />;
  if (error || !data) return <ErrorNotice error={error} />;
  const { song, uses } = data;
  return (
    <>
      <PageHeader
        back={{ to: "/songs", label: "Songs" }}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {song.title}
            {song.archived && <Badge>Archived</Badge>}
          </span>
        }
        description={song.author ?? undefined}
        actions={
          <>
            <Button
              variant="ghost"
              icon={<Trash2 className="size-4" />}
              onClick={async () => {
                if (
                  await confirm({
                    title: `Delete ${song.title}?`,
                    message: uses.length ? "Services that used it keep the title, but its history here is lost. Archiving keeps the history." : "This can't be undone.",
                  })
                ) {
                  await del.mutateAsync(song.id);
                  toast("Song deleted");
                  navigate("/songs");
                }
              }}
            >
              Delete
            </Button>
            <Button
              icon={<Archive className="size-4" />}
              loading={save.isPending}
              onClick={() => save.mutate({ archived: !song.archived }, { onSuccess: () => toast(song.archived ? "Song restored" : "Song archived") })}
            >
              {song.archived ? "Restore" : "Archive"}
            </Button>
            <Button icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>Edit</Button>
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card>
          <CardHeader title="Services" description={song.timesUsed ? `${pluralize(song.timesUsed, "time")} in the past year` : "Not sung in the past year"} />
          {uses.length === 0 ? (
            <EmptyState icon={<Music className="size-5" />} title="Not on any service yet" />
          ) : (
            <ul className="divide-y divide-zinc-100 px-5 dark:divide-zinc-800">
              {uses.map((u) => (
                <li key={`${u.serviceId}-${u.key}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <Link to={`/services/${u.serviceId}`} className="font-medium hover:text-brand-700 dark:hover:text-brand-300">
                    {formatDay(u.date, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}
                  </Link>
                  <span className="text-zinc-500">{u.title}{u.key ? ` · ${u.key}` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="h-fit">
          <dl className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
            {[
              ["Key", song.defaultKey],
              ["CCLI #", song.ccliNumber],
              ["BPM", song.bpm],
              ["Length", formatLength(song.durationSeconds)],
              ["Themes", song.themes.join(", ")],
            ].map(([label, value]) => (
              <div key={label as string} className="flex justify-between gap-3 px-5 py-2.5">
                <dt className="text-zinc-500">{label}</dt>
                <dd className="text-right">{value || "—"}</dd>
              </div>
            ))}
            {(song.chartUrl || song.lyricsUrl || song.youtubeUrl || song.loopUrl) && (
              <div className="px-5 py-3">
                <SongLinks song={song} />
              </div>
            )}
            {song.notes && <p className="px-5 py-3 whitespace-pre-line text-zinc-600 dark:text-zinc-400">{song.notes}</p>}
          </dl>
        </Card>
      </div>
      <SongDialog key={song.updatedAt} song={song} open={editing} onClose={() => setEditing(false)} />
    </>
  );
}

