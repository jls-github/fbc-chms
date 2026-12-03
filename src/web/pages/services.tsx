import clsx from "clsx";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarPlus,
  CalendarRange,
  CopyPlus,
  GripVertical,
  Heading,
  ListPlus,
  Mail,
  Music,
  Pencil,
  Plus,
  Printer,
  Send,
  Trash2,
  Undo2,
  UserPlus,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ASSIGNMENT_STATUS_LABELS, type AssignmentStatus, type ServiceItemKind } from "@shared/constants";
import type { Assignment, PersonRef, Service, ServiceItem, ServiceSummary, Song, Team } from "@shared/schemas";
import {
  Avatar,
  Badge,
  Button,
  ButtonLink,
  Card,
  CardHeader,
  EmptyState,
  ErrorNotice,
  Field,
  IconButton,
  Input,
  LoadingPage,
  Modal,
  PageHeader,
  PersonPicker,
  Segmented,
  Select,
  Textarea,
  useConfirm,
  useToast,
} from "../components/ui";
import { errorMessage } from "../lib/api";
import { useForm } from "../lib/form";
import { addMinutes, formatClock, formatDay, formatLength, fullName, pluralize, sinceLabel, todayIso } from "../lib/format";
import { useBatchServices, useCreateService, useMembers, useService, useServiceActions, useServices, useSongs, useTeams, useTemplates } from "../lib/queries";
import { SongLinks } from "./songs";

// ----------------------------------------------------------------- shared

export const longDate = (iso: string) => formatDay(iso, { weekday: "long", month: "long", day: "numeric" });

const STATUS_STYLES: Record<AssignmentStatus, string> = {
  pending: "bg-zinc-100 text-zinc-600 ring-zinc-500/15 dark:bg-zinc-800 dark:text-zinc-300",
  accepted: "bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-300",
  declined: "bg-red-50 text-red-700 ring-red-600/20 dark:bg-red-500/10 dark:text-red-300",
};

export function AssignmentStatusChip({ status }: { status: AssignmentStatus }) {
  return (
    <span className={clsx("inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", STATUS_STYLES[status])}>
      {ASSIGNMENT_STATUS_LABELS[status]}
    </span>
  );
}

export function KindIcon({ kind, className = "size-4" }: { kind: ServiceItemKind; className?: string }) {
  if (kind === "song") return <Music className={clsx(className, "text-brand-600 dark:text-brand-300")} aria-label="Song" />;
  if (kind === "header") return <Heading className={clsx(className, "text-zinc-400")} aria-label="Section" />;
  return <ListPlus className={clsx(className, "text-zinc-400")} aria-label="Item" />;
}

export function StaffingMeter({ staffing }: { staffing: ServiceSummary["staffing"] }) {
  const { slots, filled, accepted, declined } = staffing;
  if (!slots) return <span className="text-xs text-zinc-400">No volunteer slots</span>;
  const pct = (n: number) => `${(n / slots) * 100}%`;
  return (
    <div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800" aria-hidden>
        <div className="bg-emerald-500" style={{ width: pct(accepted) }} />
        <div className="bg-zinc-400" style={{ width: pct(filled - accepted) }} />
        <div className="bg-red-500" style={{ width: pct(declined) }} />
      </div>
      <p className="mt-1.5 text-xs text-zinc-500">
        {accepted}/{slots} confirmed
        {filled - accepted > 0 && ` · ${filled - accepted} waiting`}
        {declined > 0 && <span className="text-red-600 dark:text-red-400"> · {declined} can't make it</span>}
        {slots - filled - declined > 0 && <span className="text-amber-700 dark:text-amber-400"> · {slots - filled - declined} open</span>}
      </p>
    </div>
  );
}

/** Teams' rosters first (in roster order), then everyone else. */
export function peopleForTeam(people: PersonRef[], team: Team | undefined) {
  if (!team) return people;
  const ids = new Set([...(team.leader ? [team.leader.id] : []), ...team.members.map((m) => m.id)]);
  return [...people.filter((p) => ids.has(p.id)), ...people.filter((p) => !ids.has(p.id))];
}

// ------------------------------------------------------------ list page

function NewServiceDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: templates = [] } = useTemplates();
  const create = useCreateService();
  const navigate = useNavigate();
  const form = useForm({ templateId: "", date: "", time: "", title: "", sermonTitle: "", scripture: "", seriesName: "" });
  const template = templates.find((t) => String(t.id) === form.values.templateId);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void form.handle(async () => {
      const s = await create.mutateAsync({ ...form.values, templateId: form.values.templateId ? Number(form.values.templateId) : null });
      onClose();
      navigate(`/services/${s.id}`);
    });
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New service"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="new-service" loading={create.isPending}>Create</Button>
        </>
      }
    >
      <form id="new-service" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        {form.formError && <p className="text-sm text-red-600 sm:col-span-2">{form.formError}</p>}
        <Field label="Start from" htmlFor="templateId" className="sm:col-span-2" hint={template ? `${pluralize(template.items.length, "item")} and ${pluralize(template.positions.reduce((n, p) => n + p.quantity, 0), "volunteer slot")}` : "A blank plan"}>
          <Select {...form.bind("templateId")}>
            <option value="">Blank</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Date" htmlFor="date" error={form.errors.date}>
          <Input type="date" {...form.bind("date")} required />
        </Field>
        <Field label="Time" htmlFor="time" error={form.errors.time} hint={template?.defaultTime ? `Defaults to ${formatClock(template.defaultTime)}` : undefined}>
          <Input type="time" {...form.bind("time")} />
        </Field>
        <Field label="Title" htmlFor="title" className="sm:col-span-2" hint={template ? `Defaults to "${template.name}"` : undefined}>
          <Input {...form.bind("title")} placeholder={template?.name ?? "e.g. Christmas Eve"} />
        </Field>
        <Field label="Sermon" htmlFor="sermonTitle" className="sm:col-span-2">
          <Input {...form.bind("sermonTitle")} />
        </Field>
        <Field label="Scripture" htmlFor="scripture">
          <Input {...form.bind("scripture")} placeholder="John 10:1–18" />
        </Field>
        <Field label="Series" htmlFor="seriesName">
          <Input {...form.bind("seriesName")} />
        </Field>
      </form>
    </Modal>
  );
}

function BatchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: templates = [] } = useTemplates();
  const batch = useBatchServices();
  const toast = useToast();
  const form = useForm({ templateId: "", from: todayIso(), through: "" });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void form.handle(async () => {
      const created = await batch.mutateAsync({ templateId: Number(form.values.templateId), from: form.values.from, through: form.values.through });
      toast(created.length ? `Added ${pluralize(created.length, "Sunday")}` : "Those Sundays already have services");
      onClose();
    });
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add several Sundays"
      description="Creates a service from the template on every Sunday in the range, skipping Sundays that already have one."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="batch-services" loading={batch.isPending} disabled={!form.values.templateId || !form.values.through}>
            Add Sundays
          </Button>
        </>
      }
    >
      <form id="batch-services" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        {form.formError && <p className="text-sm text-red-600 sm:col-span-2">{form.formError}</p>}
        <Field label="Template" htmlFor="templateId" className="sm:col-span-2" error={form.errors.templateId}>
          <Select {...form.bind("templateId")} required>
            <option value="">Choose…</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="From" htmlFor="from" error={form.errors.from}>
          <Input type="date" {...form.bind("from")} required />
        </Field>
        <Field label="Through" htmlFor="through" error={form.errors.through}>
          <Input type="date" {...form.bind("through")} required />
        </Field>
      </form>
    </Modal>
  );
}

export function ServicesPage() {
  const [when, setWhen] = useState<"upcoming" | "past">("upcoming");
  const today = todayIso();
  const range = when === "upcoming" ? { from: today } : { from: formatIso(-84), to: formatIso(-1) };
  const { data: services, isLoading, error } = useServices(range);
  const { data: templates } = useTemplates();
  const [creating, setCreating] = useState(false);
  const [batching, setBatching] = useState(false);
  const list = when === "past" ? [...(services ?? [])].reverse() : services;
  return (
    <>
      <PageHeader
        title="Services"
        description="Plan each service's order, songs and people"
        actions={
          <>
            <ButtonLink to="/services/templates" icon={<CopyPlus className="size-4" />}>Templates</ButtonLink>
            <Button icon={<CalendarRange className="size-4" />} onClick={() => setBatching(true)} disabled={!templates?.length}>
              Add several
            </Button>
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>New service</Button>
          </>
        }
      />
      <div className="mb-4">
        <Segmented
          label="Which services"
          value={when}
          onChange={setWhen}
          options={[
            { value: "upcoming", label: "Upcoming" },
            { value: "past", label: "Past 12 weeks" },
          ]}
        />
      </div>
      {isLoading ? (
        <LoadingPage />
      ) : error || !list ? (
        <ErrorNotice error={error} />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={<CalendarPlus className="size-5" />}
            title={when === "upcoming" ? "No upcoming services" : "No services in the past 12 weeks"}
            description={
              when === "upcoming"
                ? templates?.length
                  ? "Add the next few Sundays from a template."
                  : "Start by making a template of your usual Sunday: the order of service and the volunteers it needs."
                : undefined
            }
            action={
              when === "upcoming" &&
              (templates?.length ? (
                <Button icon={<CalendarRange className="size-4" />} onClick={() => setBatching(true)}>Add several Sundays</Button>
              ) : (
                <ButtonLink to="/services/templates" icon={<CopyPlus className="size-4" />}>Make a template</ButtonLink>
              ))
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((s) => (
            <Link
              key={s.id}
              to={`/services/${s.id}`}
              className="group flex flex-col rounded-xl border border-zinc-200 bg-white p-4 shadow-xs transition hover:border-brand-300 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-brand-700"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold tracking-wide text-brand-700 uppercase dark:text-brand-300">
                    {formatDay(s.date, { weekday: "short", month: "short", day: "numeric" })}
                    {s.time && ` · ${formatClock(s.time)}`}
                  </p>
                  <p className="mt-0.5 font-semibold group-hover:text-brand-700 dark:group-hover:text-brand-300">{s.title}</p>
                </div>
                {s.status === "draft" && <Badge>Draft</Badge>}
              </div>
              <p className="mt-1 min-h-5 text-[13px] text-zinc-500">
                {[s.sermonTitle, s.scripture].filter(Boolean).join(" · ")}
              </p>
              <div className="mt-auto pt-4">
                <StaffingMeter staffing={s.staffing} />
              </div>
            </Link>
          ))}
        </div>
      )}
      <NewServiceDialog key={creating ? "open" : "closed"} open={creating} onClose={() => setCreating(false)} />
      <BatchDialog key={batching ? "open-b" : "closed-b"} open={batching} onClose={() => setBatching(false)} />
    </>
  );
}

function formatIso(daysFromToday: number) {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  return d.toLocaleDateString("en-CA");
}

// ---------------------------------------------------------- service page

function DetailsDialog({ service, open, onClose }: { service: Service; open: boolean; onClose: () => void }) {
  const actions = useServiceActions(service.id);
  const toast = useToast();
  const form = useForm({
    date: service.date,
    time: service.time ?? "",
    title: service.title,
    sermonTitle: service.sermonTitle ?? "",
    scripture: service.scripture ?? "",
    seriesName: service.seriesName ?? "",
    notes: service.notes ?? "",
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void form.handle(async () => {
      await actions.update.mutateAsync(form.values);
      toast("Service saved");
      onClose();
    });
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Service details"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="service-details" loading={actions.update.isPending}>Save</Button>
        </>
      }
    >
      <form id="service-details" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        {form.formError && <p className="text-sm text-red-600 sm:col-span-2">{form.formError}</p>}
        <Field label="Title" htmlFor="title" className="sm:col-span-2" error={form.errors.title}>
          <Input {...form.bind("title")} />
        </Field>
        <Field label="Date" htmlFor="date" error={form.errors.date}>
          <Input type="date" {...form.bind("date")} required />
        </Field>
        <Field label="Time" htmlFor="time" error={form.errors.time}>
          <Input type="time" {...form.bind("time")} />
        </Field>
        <Field label="Sermon" htmlFor="sermonTitle" className="sm:col-span-2">
          <Input {...form.bind("sermonTitle")} />
        </Field>
        <Field label="Scripture" htmlFor="scripture">
          <Input {...form.bind("scripture")} />
        </Field>
        <Field label="Series" htmlFor="seriesName">
          <Input {...form.bind("seriesName")} />
        </Field>
        <Field label="Notes for the team" htmlFor="notes" className="sm:col-span-2">
          <Textarea {...form.bind("notes")} rows={3} />
        </Field>
      </form>
    </Modal>
  );
}

/** Searchable song list that shows when each song was last sung, so the set doesn't repeat too often. */
function SongPicker({ value, onChange }: { value: number | null; onChange: (song: Song | null) => void }) {
  const [q, setQ] = useState("");
  const { data: songs = [] } = useSongs({ q: q.trim() || undefined });
  const selected = songs.find((s) => s.id === value);
  return (
    <div className="space-y-2">
      <Input aria-label="Search songs" placeholder="Search the song library…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <ul className="max-h-56 divide-y divide-zinc-100 overflow-y-auto rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-700" role="listbox">
        {songs.length === 0 && <li className="px-3 py-2 text-sm text-zinc-500">No songs found. Add it on the Songs page.</li>}
        {songs.slice(0, 60).map((s) => (
          <li
            key={s.id}
            role="option"
            aria-selected={s.id === value}
            tabIndex={0}
            onClick={() => onChange(s.id === value ? null : s)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onChange(s))}
            className={clsx(
              "flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm",
              s.id === value ? "bg-brand-50 dark:bg-brand-500/15" : "hover:bg-zinc-50 dark:hover:bg-zinc-800/60",
            )}
          >
            <span className="min-w-0">
              <span className="block truncate font-medium">{s.title}</span>
              {s.author && <span className="block truncate text-xs text-zinc-500">{s.author}</span>}
            </span>
            <span className="shrink-0 text-right text-xs text-zinc-500">
              {s.defaultKey && <span className="mr-2 font-medium text-zinc-700 dark:text-zinc-300">{s.defaultKey}</span>}
              {s.durationSeconds && <span className="mr-2 tabular-nums">{formatLength(s.durationSeconds)}</span>}
              {s.nextUse ? `Planned ${formatDay(s.nextUse, { month: "short", day: "numeric" })}` : s.lastUsed ? sinceLabel(s.lastUsed) : "Never sung"}
            </span>
          </li>
        ))}
      </ul>
      {selected && <p className="text-xs text-zinc-500">Selected: <span className="font-medium text-zinc-800 dark:text-zinc-200">{selected.title}</span></p>}
    </div>
  );
}

type ItemDraft = {
  kind: ServiceItemKind;
  title: string;
  durationMinutes: string;
  teamId: string;
  responsibleMemberId: number | null;
  responsibleText: string;
  songId: number | null;
  songKey: string;
  notes: string;
};

export function ItemDialog({
  open,
  onClose,
  initial,
  onSave,
  saving,
  people,
  teams,
  withPeople = true,
  withSongs = true,
}: {
  open: boolean;
  onClose: () => void;
  initial: ItemDraft;
  onSave: (draft: ItemDraft) => Promise<unknown>;
  saving: boolean;
  people: PersonRef[];
  teams: Team[];
  withPeople?: boolean;
  withSongs?: boolean;
}) {
  const [d, setD] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof ItemDraft>(k: K, v: ItemDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const team = teams.find((t) => String(t.id) === d.teamId);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    onSave(d).then(onClose, (err) => setError(errorMessage(err)));
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={d.kind === "song" ? "Song" : d.kind === "header" ? "Section" : "Item"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="item-form" loading={saving}>Save</Button>
        </>
      }
    >
      <form id="item-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-6">
        {error && <p className="text-sm text-red-600 sm:col-span-6">{error}</p>}
        <div className="sm:col-span-6">
          <Segmented
            label="Kind"
            value={d.kind}
            onChange={(k) => set("kind", k)}
            options={[
              { value: "item", label: "Item" },
              { value: "song", label: "Song" },
              { value: "header", label: "Section heading" },
            ]}
          />
        </div>
        {d.kind === "song" && withSongs && (
          <div className="sm:col-span-6">
            <SongPicker
              value={d.songId}
              onChange={(s) =>
                setD((x) => ({
                  ...x,
                  songId: s?.id ?? null,
                  title: s?.title ?? x.title,
                  songKey: s ? (s.defaultKey ?? "") : x.songKey,
                  // The song's length, rounded up to the next minute.
                  durationMinutes: s?.durationSeconds ? String(Math.ceil(s.durationSeconds / 60)) : x.durationMinutes,
                }))
              }
            />
          </div>
        )}
        <Field label="Title" htmlFor="item-title" className={d.kind === "song" ? "sm:col-span-4" : "sm:col-span-6"}>
          <Input id="item-title" value={d.title} onChange={(e) => set("title", e.target.value)} required placeholder={d.kind === "header" ? "Worship, The Word, Response…" : d.kind === "song" ? "Song" : "Welcome, Announcements, Offering…"} />
        </Field>
        {d.kind === "song" && (
          <Field label="Key" htmlFor="item-key" className="sm:col-span-2">
            <Input id="item-key" value={d.songKey} onChange={(e) => set("songKey", e.target.value)} placeholder="G" />
          </Field>
        )}
        {d.kind !== "header" && (
          <>
            <Field label="Minutes" htmlFor="item-minutes" className="sm:col-span-2">
              <Input id="item-minutes" inputMode="numeric" value={d.durationMinutes} onChange={(e) => set("durationMinutes", e.target.value.replace(/\D/g, ""))} />
            </Field>
            <Field label="Team" htmlFor="item-team" className="sm:col-span-4" hint="The team's leader can edit this part (e.g. the worship leader picks songs)">
              <Select id="item-team" value={d.teamId} onChange={(e) => set("teamId", e.target.value)}>
                <option value="">None</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </Select>
            </Field>
            {withPeople && (
              <Field label="Who's leading it" htmlFor="item-person" className="sm:col-span-3">
                <PersonPicker people={peopleForTeam(people, team)} value={d.responsibleMemberId} onChange={(id) => set("responsibleMemberId", id)} placeholder="Pick a person…" />
              </Field>
            )}
            <Field label={withPeople ? "…or describe" : "Who's leading it"} htmlFor="item-who" className={withPeople ? "sm:col-span-3" : "sm:col-span-6"}>
              <Input id="item-who" value={d.responsibleText} onChange={(e) => set("responsibleText", e.target.value)} placeholder="Pastor, Youth group…" />
            </Field>
          </>
        )}
        <Field label="Notes" htmlFor="item-notes" className="sm:col-span-6">
          <Textarea id="item-notes" rows={2} value={d.notes} onChange={(e) => set("notes", e.target.value)} placeholder={d.kind === "song" ? "Skip verse 3, acapella last chorus…" : ""} />
        </Field>
      </form>
    </Modal>
  );
}

export const emptyDraft = (kind: ServiceItemKind): ItemDraft => ({
  kind,
  title: kind === "song" ? "" : "",
  durationMinutes: kind === "song" ? "4" : "",
  teamId: "",
  responsibleMemberId: null,
  responsibleText: "",
  songId: null,
  songKey: "",
  notes: "",
});

const draftFromItem = (i: ServiceItem): ItemDraft => ({
  kind: i.kind,
  title: i.title,
  durationMinutes: i.durationMinutes?.toString() ?? "",
  teamId: i.team ? String(i.team.id) : "",
  responsibleMemberId: i.responsible?.id ?? null,
  responsibleText: i.responsibleText ?? "",
  songId: i.song?.id ?? null,
  songKey: i.songKey ?? "",
  notes: i.notes ?? "",
});

const itemPayload = (d: ItemDraft) => ({
  kind: d.kind,
  title: d.title,
  durationMinutes: d.kind === "header" || !d.durationMinutes ? null : Number(d.durationMinutes),
  teamId: d.teamId ? Number(d.teamId) : null,
  responsibleMemberId: d.kind === "header" ? null : d.responsibleMemberId,
  responsibleText: d.kind === "header" ? null : d.responsibleText,
  songId: d.kind === "song" ? d.songId : null,
  songKey: d.kind === "song" ? d.songKey : null,
  notes: d.notes,
});

/** Start time of each item, counting durations from the service time. */
export function startTimes(time: string | null, items: { durationMinutes: number | null }[]) {
  let t = time;
  return items.map((i) => {
    const at = t;
    if (t && i.durationMinutes) t = addMinutes(t, i.durationMinutes);
    return at;
  });
}

/** Native drag-and-drop list with up/down buttons for keyboards and touch. */
export function useReorder<T extends { id: number }>(items: T[], onReorder: (ids: number[]) => void) {
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const ids = items.map((i) => i.id);
    const [id] = ids.splice(from, 1);
    ids.splice(to, 0, id!);
    onReorder(ids);
  };
  const rowProps = (index: number) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      setDragging(index);
      e.dataTransfer.effectAllowed = "move";
    },
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(index);
    },
    onDragEnd: () => {
      setDragging(null);
      setOver(null);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      if (dragging !== null) move(dragging, index);
      setDragging(null);
      setOver(null);
    },
  });
  return { move, rowProps, dragging, over };
}

function OrderOfService({ service, people, teams }: { service: Service; people: PersonRef[]; teams: Team[] }) {
  const actions = useServiceActions(service.id);
  const toast = useToast();
  const [editing, setEditing] = useState<{ item?: ServiceItem; draft: ItemDraft } | null>(null);
  const times = startTimes(service.time, service.items);
  const total = service.items.reduce((n, i) => n + (i.durationMinutes ?? 0), 0);
  const reorder = useReorder(service.items, (ids) => actions.reorder.mutate(ids, { onError: (e) => toast(errorMessage(e), "error") }));

  return (
    <Card>
      <CardHeader
        title="Order of service"
        description={total ? `${total} minutes${service.time ? `, ending about ${formatClock(addMinutes(service.time, total))}` : ""}` : "Drag to reorder"}
      />
      {service.items.length === 0 ? (
        <EmptyState icon={<ListPlus className="size-5" />} title="Nothing planned yet" description="Add the parts of the service below, in order." />
      ) : (
        <ol className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {service.items.map((item, index) => (
            <li
              key={item.id}
              {...reorder.rowProps(index)}
              className={clsx(
                "group flex items-start gap-2 px-3 py-2 sm:px-4",
                item.kind === "header" && "bg-zinc-50/80 dark:bg-zinc-800/40",
                reorder.dragging === index && "opacity-40",
                reorder.over === index && reorder.dragging !== null && reorder.dragging !== index && "shadow-[inset_0_2px_0_var(--color-brand-500)]",
              )}
            >
              <GripVertical className="mt-1 size-4 shrink-0 cursor-grab text-zinc-300 group-hover:text-zinc-400" aria-hidden />
              <span className="mt-0.5 w-16 shrink-0 text-xs text-zinc-500 tabular-nums">{item.kind !== "header" && times[index] ? formatClock(times[index]) : ""}</span>
              <div className="min-w-0 flex-1">
                {item.kind === "header" ? (
                  <p className="text-xs font-semibold tracking-wide text-zinc-600 uppercase dark:text-zinc-300">{item.title}</p>
                ) : (
                  <>
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                      <KindIcon kind={item.kind} className="size-3.5" />
                      {item.title}
                      {item.songKey && <Badge>Key of {item.songKey}</Badge>}
                      {item.kind === "song" && !item.song && <span className="text-xs font-normal text-amber-700 dark:text-amber-400">Pick a song</span>}
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {[item.responsible ? fullName(item.responsible) : item.responsibleText, item.team?.name, item.song?.author, item.song?.ccliNumber && `CCLI ${item.song.ccliNumber}`]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {item.song && (
                      <div className="mt-1">
                        <SongLinks song={item.song} />
                      </div>
                    )}
                    {item.notes && <p className="mt-1 text-xs whitespace-pre-line text-zinc-600 dark:text-zinc-400">{item.notes}</p>}
                  </>
                )}
              </div>
              {item.durationMinutes ? <span className="mt-0.5 shrink-0 text-xs text-zinc-500 tabular-nums">{item.durationMinutes} min</span> : null}
              <div className="flex shrink-0 opacity-60 group-hover:opacity-100 focus-within:opacity-100">
                <IconButton label="Move up" onClick={() => reorder.move(index, index - 1)} disabled={index === 0} className="size-7">
                  <ArrowUp className="size-3.5" />
                </IconButton>
                <IconButton label="Move down" onClick={() => reorder.move(index, index + 1)} disabled={index === service.items.length - 1} className="size-7">
                  <ArrowDown className="size-3.5" />
                </IconButton>
                <IconButton label={`Edit ${item.title}`} onClick={() => setEditing({ item, draft: draftFromItem(item) })} className="size-7">
                  <Pencil className="size-3.5" />
                </IconButton>
                <IconButton label={`Remove ${item.title}`} onClick={() => actions.removeItem.mutate(item.id, { onError: (e) => toast(errorMessage(e), "error") })} className="size-7">
                  <Trash2 className="size-3.5" />
                </IconButton>
              </div>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap gap-2 border-t border-zinc-100 px-4 py-3 dark:border-zinc-800">
        <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setEditing({ draft: emptyDraft("item") })}>Item</Button>
        <Button size="sm" icon={<Music className="size-3.5" />} onClick={() => setEditing({ draft: emptyDraft("song") })}>Song</Button>
        <Button size="sm" icon={<Heading className="size-3.5" />} onClick={() => setEditing({ draft: emptyDraft("header") })}>Section</Button>
      </div>
      {editing && (
        <ItemDialog
          open
          onClose={() => setEditing(null)}
          initial={editing.draft}
          people={people}
          teams={teams}
          saving={actions.addItem.isPending || actions.updateItem.isPending}
          onSave={(d) =>
            editing.item ? actions.updateItem.mutateAsync({ itemId: editing.item.id, ...itemPayload(d) }) : actions.addItem.mutateAsync(itemPayload(d))
          }
        />
      )}
    </Card>
  );
}

function AssignmentDialog({
  service,
  assignment,
  people,
  teams,
  onClose,
}: {
  service: Service;
  assignment: Assignment;
  people: PersonRef[];
  teams: Team[];
  onClose: () => void;
}) {
  const actions = useServiceActions(service.id);
  const toast = useToast();
  const team = teams.find((t) => t.id === assignment.team?.id);
  const [memberId, setMemberId] = useState<number | null>(assignment.member?.id ?? null);
  const [positionName, setPositionName] = useState(assignment.positionName);
  const [status, setStatus] = useState<AssignmentStatus>(assignment.status);
  const otherwiseServing = new Set(service.assignments.filter((a) => a.id !== assignment.id && a.member).map((a) => a.member!.id));
  const changedPerson = memberId !== (assignment.member?.id ?? null);

  const save = () =>
    actions.updateAssignment.mutate(
      { assignmentId: assignment.id, memberId, positionName, ...(changedPerson ? {} : { status }) },
      {
        onSuccess: (s) => {
          const a = s.assignments.find((x) => x.id === assignment.id);
          toast(changedPerson && memberId && service.status === "published" ? `Asked ${a?.member?.firstName ?? "them"} to confirm` : "Saved");
          onClose();
        },
        onError: (e) => toast(errorMessage(e), "error"),
      },
    );

  return (
    <Modal
      open
      onClose={onClose}
      title={assignment.positionName}
      description={[assignment.team?.name, longDate(service.date)].filter(Boolean).join(" · ")}
      footer={
        <>
          <Button
            variant="ghost"
            className="mr-auto"
            icon={<Trash2 className="size-4" />}
            onClick={() => actions.removeAssignment.mutate(assignment.id, { onSuccess: () => (toast("Slot removed"), onClose()) })}
          >
            Remove slot
          </Button>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} loading={actions.updateAssignment.isPending}>Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Position" htmlFor="position">
          <Input id="position" value={positionName} onChange={(e) => setPositionName(e.target.value)} />
        </Field>
        <Field label="Who" htmlFor="who" hint={team ? `${team.name} members are listed first` : undefined}>
          <PersonPicker people={peopleForTeam(people, team)} value={memberId} onChange={setMemberId} placeholder="Search people…" autoFocus={!memberId} />
        </Field>
        {memberId && otherwiseServing.has(memberId) && (
          <p className="flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-400">
            <AlertTriangle className="size-4" aria-hidden /> Already serving another position on this service.
          </p>
        )}
        {assignment.member && !changedPerson && (
          <>
            <Field label="Answer" htmlFor="status" hint="Record an answer someone gave you in person">
              <Select id="status" value={status} onChange={(e) => setStatus(e.target.value as AssignmentStatus)}>
                {(["pending", "accepted", "declined"] as const).map((s) => (
                  <option key={s} value={s}>{ASSIGNMENT_STATUS_LABELS[s]}</option>
                ))}
              </Select>
            </Field>
            {assignment.declineNote && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-200">"{assignment.declineNote}"</p>}
            {assignment.conflicts.map((c) => (
              <p key={c} className="flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-400">
                <AlertTriangle className="size-4" aria-hidden /> {c}
              </p>
            ))}
            {service.status === "published" && (
              <Button
                size="sm"
                icon={<Mail className="size-3.5" />}
                loading={actions.resend.isPending}
                onClick={() =>
                  actions.resend.mutate(assignment.id, {
                    onSuccess: (r) => toast(r.sent ? "Request sent again" : `${assignment.member!.firstName} has no email address on file`, r.sent ? "success" : "error"),
                  })
                }
              >
                Email the request again
              </Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

function AddSlotForm({ service, teams }: { service: Service; teams: Team[] }) {
  const actions = useServiceActions(service.id);
  const toast = useToast();
  const [teamId, setTeamId] = useState("");
  const [positionName, setPositionName] = useState("");
  return (
    <form
      className="grid grid-cols-[1fr_auto] gap-2 border-t border-zinc-100 px-4 py-3 sm:grid-cols-[9rem_1fr_auto] dark:border-zinc-800"
      onSubmit={(e) => {
        e.preventDefault();
        actions.addAssignment.mutate(
          { teamId: teamId ? Number(teamId) : null, positionName },
          { onSuccess: () => setPositionName(""), onError: (err) => toast(errorMessage(err), "error") },
        );
      }}
    >
      <Select aria-label="Team" value={teamId} onChange={(e) => setTeamId(e.target.value)} className="col-span-2 sm:col-span-1">
        <option value="">No team</option>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>{t.name}</option>
        ))}
      </Select>
      <Input aria-label="Position" placeholder="Position" value={positionName} onChange={(e) => setPositionName(e.target.value)} required />
      <Button type="submit" icon={<UserPlus className="size-4" />} loading={actions.addAssignment.isPending}>Add</Button>
    </form>
  );
}

function PeoplePanel({ service, people, teams }: { service: Service; people: PersonRef[]; teams: Team[] }) {
  const [open, setOpen] = useState<Assignment | null>(null);
  const groups = useMemo(() => {
    const map = new Map<string, Assignment[]>();
    for (const a of service.assignments) {
      const key = a.team?.name ?? "Other";
      map.set(key, [...(map.get(key) ?? []), a]);
    }
    return [...map.entries()];
  }, [service.assignments]);
  return (
    <Card className="h-fit">
      <CardHeader title="People" description={<StaffingMeter staffing={service.staffing} />} />
      {groups.length === 0 ? (
        <EmptyState icon={<UserPlus className="size-5" />} title="No volunteer slots" description="Add positions like Greeter or Nursery below." />
      ) : (
        <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {groups.map(([teamName, list]) => (
            <section key={teamName} className="px-4 py-3">
              <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-zinc-500 uppercase">{teamName}</h3>
              <ul className="space-y-1">
                {list.map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => setOpen(a)}
                      className={clsx(
                        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/60",
                        !a.member && "border border-dashed border-zinc-300 dark:border-zinc-700",
                        a.status === "declined" && a.member && "bg-red-50/60 dark:bg-red-500/5",
                      )}
                    >
                      {a.member ? <Avatar person={a.member} size="sm" /> : <span className="flex size-7 items-center justify-center rounded-full bg-zinc-100 text-zinc-400 dark:bg-zinc-800"><Plus className="size-3.5" /></span>}
                      <span className="min-w-0 flex-1">
                        <span className={clsx("block truncate text-sm", a.member ? "font-medium" : "text-zinc-500")}>{a.member ? fullName(a.member) : "Needs someone"}</span>
                        <span className="block truncate text-xs text-zinc-500">{a.positionName}</span>
                      </span>
                      {a.conflicts.length > 0 && (
                        <span title={a.conflicts.join("\n")}>
                          <AlertTriangle className="size-4 text-amber-500" aria-label={a.conflicts.join(", ")} />
                        </span>
                      )}
                      {a.member && <AssignmentStatusChip status={a.status} />}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <AddSlotForm service={service} teams={teams} />
      {open && <AssignmentDialog key={open.id} service={service} assignment={open} people={people} teams={teams} onClose={() => setOpen(null)} />}
    </Card>
  );
}

export function ServicePage() {
  const id = Number(useParams().id);
  const { data: service, isLoading, error } = useService(id);
  const { data: people = [] } = useMembers();
  const { data: teams = [] } = useTeams();
  const actions = useServiceActions(id);
  const confirm = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState("");

  if (isLoading) return <LoadingPage />;
  if (error || !service) return <ErrorNotice error={error} />;
  const past = service.date < todayIso();
  const unasked = service.assignments.filter((a) => a.member && !a.notifiedAt && a.status === "pending").length;

  let publishAction: ReactNode = null;
  if (!past) {
    publishAction =
      service.status === "draft" ? (
        <Button
          variant="primary"
          icon={<Send className="size-4" />}
          loading={actions.publish.isPending}
          onClick={async () => {
            if (
              await confirm({
                title: "Publish and ask volunteers?",
                message: `${unasked ? `${pluralize(unasked, "person", "people")} will get an email asking them to confirm. ` : ""}Everyone serving will be able to see the plan in the app.`,
                confirmLabel: "Publish",
                danger: false,
              })
            ) {
              actions.publish.mutate(undefined, {
                onSuccess: (r) => toast(r.notified ? `Published · asked ${pluralize(r.notified, "person", "people")} to confirm` : "Published"),
                onError: (e) => toast(errorMessage(e), "error"),
              });
            }
          }}
        >
          Publish
        </Button>
      ) : unasked > 0 ? (
        <Button variant="primary" icon={<Send className="size-4" />} loading={actions.publish.isPending} onClick={() => actions.publish.mutate(undefined, { onSuccess: (r) => toast(`Asked ${pluralize(r.notified, "person", "people")} to confirm`) })}>
          Ask {unasked} new
        </Button>
      ) : null;
  }

  return (
    <>
      <PageHeader
        back={{ to: "/services", label: "Services" }}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {service.title}
            {service.status === "draft" ? <Badge>Draft</Badge> : <Badge className="bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">Published</Badge>}
          </span>
        }
        description={
          <>
            <span className="font-medium text-zinc-700 dark:text-zinc-300">
              {longDate(service.date)}
              {service.time && ` at ${formatClock(service.time)}`}
            </span>
            {[service.sermonTitle, service.scripture, service.seriesName && `${service.seriesName} series`].filter(Boolean).map((x) => ` · ${x}`)}
          </>
        }
        actions={
          <>
            <Button variant="ghost" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>Details</Button>
            <ButtonLink to={`/services/${service.id}/print`} variant="ghost" icon={<Printer className="size-4" />}>Print</ButtonLink>
            <Button variant="ghost" icon={<CopyPlus className="size-4" />} onClick={() => setSavingTemplate(true)}>Save as template</Button>
            {service.status === "published" && !past && (
              <Button variant="ghost" icon={<Undo2 className="size-4" />} onClick={() => actions.unpublish.mutate(undefined, { onSuccess: () => toast("Back to draft") })}>
                Unpublish
              </Button>
            )}
            <IconButton
              label="Delete service"
              onClick={async () => {
                if (await confirm({ title: `Delete ${service.title} on ${formatDay(service.date)}?`, message: "Its order of service and volunteer slots are deleted too." })) {
                  await actions.remove.mutateAsync();
                  toast("Service deleted");
                  navigate("/services");
                }
              }}
            >
              <Trash2 className="size-4" />
            </IconButton>
            {publishAction}
          </>
        }
      />
      {service.notes && <p className="-mt-2 mb-6 max-w-3xl text-sm whitespace-pre-line text-zinc-600 dark:text-zinc-400">{service.notes}</p>}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_22rem]">
        <OrderOfService service={service} people={people} teams={teams} />
        <PeoplePanel service={service} people={people} teams={teams} />
      </div>
      <DetailsDialog key={service.publishedAt ?? service.date + service.title} service={service} open={editing} onClose={() => setEditing(false)} />
      <Modal
        open={savingTemplate}
        onClose={() => setSavingTemplate(false)}
        title="Save as template"
        description="Keeps this order of service (songs become empty song slots) and these volunteer positions, without the people."
        footer={
          <>
            <Button variant="ghost" onClick={() => setSavingTemplate(false)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!templateName.trim()}
              loading={actions.saveAsTemplate.isPending}
              onClick={() =>
                actions.saveAsTemplate.mutate(templateName, {
                  onSuccess: (t) => {
                    toast(`Template "${t.name}" saved`);
                    setSavingTemplate(false);
                    setTemplateName("");
                  },
                  onError: (e) => toast(errorMessage(e), "error"),
                })
              }
            >
              Save template
            </Button>
          </>
        }
      >
        <Field label="Template name" htmlFor="template-name">
          <Input id="template-name" value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder="Communion Sunday" autoFocus />
        </Field>
      </Modal>
    </>
  );
}

// --------------------------------------------------------- print run sheet

export function ServicePrintPage() {
  const id = Number(useParams().id);
  const { data: service, isLoading, error } = useService(id);
  if (isLoading) return <LoadingPage />;
  if (error || !service) return <ErrorNotice error={error} />;
  const times = startTimes(service.time, service.items);
  const byTeam = new Map<string, Assignment[]>();
  for (const a of service.assignments) byTeam.set(a.team?.name ?? "Other", [...(byTeam.get(a.team?.name ?? "Other") ?? []), a]);
  return (
    <div className="mx-auto max-w-3xl bg-white p-8 text-black print:p-0">
      <style>{"@page { size: letter; margin: 0.5in; }"}</style>
      <div className="mb-6 flex items-start justify-between gap-4 print:hidden">
        <Link to={`/services/${service.id}`} className="text-sm text-zinc-600 hover:underline">← Back to the plan</Link>
        <Button variant="primary" icon={<Printer className="size-4" />} onClick={() => window.print()}>Print</Button>
      </div>
      <h1 className="text-2xl font-bold">{service.title}</h1>
      <p className="text-sm">
        {longDate(service.date)}
        {service.time && ` · ${formatClock(service.time)}`}
        {[service.sermonTitle, service.scripture].filter(Boolean).map((x) => ` · ${x}`)}
      </p>
      {service.notes && <p className="mt-2 text-sm whitespace-pre-line">{service.notes}</p>}
      <table className="mt-5 w-full border-collapse text-sm">
        <thead>
          <tr className="border-b-2 border-black text-left">
            <th className="w-20 py-1">Time</th>
            <th className="py-1">Item</th>
            <th className="py-1">Who</th>
            <th className="w-14 py-1 text-right">Min</th>
          </tr>
        </thead>
        <tbody>
          {service.items.map((i, idx) =>
            i.kind === "header" ? (
              <tr key={i.id} className="border-b border-zinc-400">
                <td colSpan={4} className="pt-3 pb-1 text-xs font-bold tracking-wide uppercase">{i.title}</td>
              </tr>
            ) : (
              <tr key={i.id} className="border-b border-zinc-200 align-top" style={{ breakInside: "avoid" }}>
                <td className="py-1.5 tabular-nums">{times[idx] ? formatClock(times[idx]) : ""}</td>
                <td className="py-1.5">
                  <span className="font-medium">{i.title}</span>
                  {i.songKey && <span> ({i.songKey})</span>}
                  {i.song?.ccliNumber && <span className="text-xs text-zinc-600"> · CCLI {i.song.ccliNumber}</span>}
                  {i.notes && <span className="block text-xs whitespace-pre-line text-zinc-700">{i.notes}</span>}
                </td>
                <td className="py-1.5">{i.responsible ? fullName(i.responsible) : i.responsibleText}</td>
                <td className="py-1.5 text-right tabular-nums">{i.durationMinutes ?? ""}</td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      {byTeam.size > 0 && (
        <>
          <h2 className="mt-6 mb-2 text-base font-bold">Serving</h2>
          <div className="grid grid-cols-2 gap-x-8 gap-y-3 text-sm">
            {[...byTeam.entries()].map(([team, list]) => (
              <div key={team} style={{ breakInside: "avoid" }}>
                <p className="text-xs font-bold tracking-wide uppercase">{team}</p>
                {list.map((a) => (
                  <p key={a.id}>
                    {a.positionName}: {a.member && a.status !== "declined" ? fullName(a.member) : "________________"}
                  </p>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
