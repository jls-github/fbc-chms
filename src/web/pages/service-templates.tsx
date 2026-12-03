import clsx from "clsx";
import { ArrowDown, ArrowUp, CopyPlus, GripVertical, Heading, Music, Pencil, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { ServiceTemplate } from "@shared/schemas";
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNotice,
  Field,
  IconButton,
  Input,
  LoadingPage,
  PageHeader,
  Select,
  Textarea,
  useConfirm,
  useToast,
} from "../components/ui";
import { errorMessage } from "../lib/api";
import { addMinutes, formatClock, fullName, pluralize } from "../lib/format";
import { useDeleteTemplate, useMembers, useSaveTemplate, useTeams, useTemplate, useTemplates } from "../lib/queries";
import { emptyDraft, ItemDialog, KindIcon, startTimes, useReorder } from "./services";

type Draft = ReturnType<typeof emptyDraft>;
type LocalItem = Draft & { id: number };
type LocalPosition = { id: number; teamId: string; name: string; quantity: string };

let nextLocalId = -1;
const localId = () => nextLocalId--;

function toLocal(t?: ServiceTemplate) {
  return {
    name: t?.name ?? "",
    defaultTime: t?.defaultTime ?? "10:30",
    description: t?.description ?? "",
    items: (t?.items ?? []).map(
      (i): LocalItem => ({
        id: i.id,
        kind: i.kind,
        title: i.title,
        durationMinutes: i.durationMinutes?.toString() ?? "",
        teamId: i.team ? String(i.team.id) : "",
        responsibleMemberId: i.defaultMember?.id ?? null,
        responsibleText: i.responsibleText ?? "",
        songId: null,
        songKey: "",
        notes: i.notes ?? "",
      }),
    ),
    positions: (t?.positions ?? []).map((p): LocalPosition => ({ id: p.id, teamId: p.team ? String(p.team.id) : "", name: p.name, quantity: String(p.quantity) })),
  };
}

export function TemplatesPage() {
  const { data: templates, isLoading, error } = useTemplates();
  if (isLoading) return <LoadingPage />;
  if (error || !templates) return <ErrorNotice error={error} />;
  return (
    <>
      <PageHeader
        back={{ to: "/services", label: "Services" }}
        title="Service templates"
        description="Your usual order of service and the volunteers it needs. New services start from a template; changing a template never changes services already planned."
        actions={<Link to="/services/templates/new"><Button variant="primary" icon={<Plus className="size-4" />}>New template</Button></Link>}
      />
      {templates.length === 0 ? (
        <Card>
          <EmptyState
            icon={<CopyPlus className="size-5" />}
            title="No templates yet"
            description="Make one for a regular Sunday: welcome, songs, sermon… plus slots for greeters, nursery and the worship team."
          />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {templates.map((t) => (
            <Link
              key={t.id}
              to={`/services/templates/${t.id}`}
              className="group flex flex-col rounded-xl border border-zinc-200 bg-white p-4 shadow-xs transition hover:border-brand-300 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-brand-700"
            >
              <p className="font-semibold group-hover:text-brand-700 dark:group-hover:text-brand-300">{t.name}</p>
              <p className="mt-1 text-[13px] text-zinc-500">
                {[t.defaultTime && formatClock(t.defaultTime), pluralize(t.items.length, "item"), pluralize(t.positions.reduce((n, p) => n + p.quantity, 0), "volunteer slot")]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {t.description && <p className="mt-2 line-clamp-2 text-[13px] text-zinc-600 dark:text-zinc-400">{t.description}</p>}
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

export function TemplatePage() {
  const param = useParams().id;
  const isNew = param === "new";
  const id = isNew ? 0 : Number(param);
  const { data: template, isLoading, error } = useTemplate(id);
  if (!isNew && isLoading) return <LoadingPage />;
  if (!isNew && (error || !template)) return <ErrorNotice error={error} />;
  return <TemplateEditor key={template?.updatedAt ?? "new"} template={isNew ? undefined : template} />;
}

function TemplateEditor({ template }: { template?: ServiceTemplate }) {
  const [state, setState] = useState(() => toLocal(template));
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState<{ index: number | null; draft: Draft } | null>(null);
  const { data: teams = [] } = useTeams();
  const { data: people = [] } = useMembers();
  const save = useSaveTemplate(template?.id);
  const del = useDeleteTemplate();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [errors, setErrors] = useState<string | null>(null);

  const update = (patch: Partial<typeof state>) => {
    setState((s) => ({ ...s, ...patch }));
    setDirty(true);
  };
  const reorder = useReorder(state.items, (ids) => update({ items: ids.map((i) => state.items.find((x) => x.id === i)!) }));
  const times = startTimes(state.defaultTime || null, state.items.map((i) => ({ durationMinutes: i.durationMinutes ? Number(i.durationMinutes) : null })));
  const total = state.items.reduce((n, i) => n + (Number(i.durationMinutes) || 0), 0);
  const teamName = (teamId: string) => teams.find((t) => String(t.id) === teamId)?.name;
  const personName = (memberId: number | null) => {
    const p = people.find((x) => x.id === memberId);
    return p ? fullName(p) : null;
  };

  const submit = () => {
    setErrors(null);
    save.mutate(
      {
        name: state.name,
        defaultTime: state.defaultTime,
        description: state.description,
        items: state.items.map((i) => ({
          kind: i.kind,
          title: i.title,
          durationMinutes: i.kind === "header" || !i.durationMinutes ? null : Number(i.durationMinutes),
          teamId: i.teamId ? Number(i.teamId) : null,
          defaultMemberId: i.responsibleMemberId,
          responsibleText: i.responsibleText,
          notes: i.notes,
        })),
        positions: state.positions.filter((p) => p.name.trim()).map((p) => ({ teamId: p.teamId ? Number(p.teamId) : null, name: p.name, quantity: Number(p.quantity) || 1 })),
      },
      {
        onSuccess: (t) => {
          toast("Template saved");
          setDirty(false);
          if (!template) navigate(`/services/templates/${t.id}`, { replace: true });
        },
        onError: (e) => setErrors(errorMessage(e)),
      },
    );
  };

  return (
    <>
      <PageHeader
        back={{ to: "/services/templates", label: "Templates" }}
        title={template ? template.name : "New template"}
        actions={
          <>
            {template && (
              <Button
                variant="ghost"
                icon={<Trash2 className="size-4" />}
                onClick={async () => {
                  if (await confirm({ title: `Delete ${template.name}?`, message: "Services already made from it are kept." })) {
                    await del.mutateAsync(template.id);
                    toast("Template deleted");
                    navigate("/services/templates");
                  }
                }}
              >
                Delete
              </Button>
            )}
            <Button variant="primary" onClick={submit} loading={save.isPending} disabled={!state.name.trim() || (!dirty && !!template)}>
              {dirty || !template ? "Save template" : "Saved"}
            </Button>
          </>
        }
      />
      {errors && <p className="mb-4 text-sm text-red-600">{errors}</p>}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <Card className="grid gap-4 p-5 sm:grid-cols-[1fr_9rem]">
            <Field label="Name" htmlFor="name">
              <Input id="name" value={state.name} onChange={(e) => update({ name: e.target.value })} placeholder="Sunday Morning" autoFocus={!template} />
            </Field>
            <Field label="Usual start time" htmlFor="defaultTime">
              <Input id="defaultTime" type="time" value={state.defaultTime} onChange={(e) => update({ defaultTime: e.target.value })} />
            </Field>
            <Field label="Description" htmlFor="description" className="sm:col-span-2">
              <Textarea id="description" rows={2} value={state.description} onChange={(e) => update({ description: e.target.value })} />
            </Field>
          </Card>
          <Card>
            <CardHeader title="Order of service" description={total ? `${total} minutes` : "Drag to reorder"} />
            {state.items.length === 0 ? (
              <EmptyState title="No items yet" description="Add sections, items and song slots in order." />
            ) : (
              <ol className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {state.items.map((item, index) => (
                  <li
                    key={item.id}
                    {...reorder.rowProps(index)}
                    className={clsx(
                      "group flex items-center gap-2 px-4 py-2",
                      item.kind === "header" && "bg-zinc-50/80 dark:bg-zinc-800/40",
                      reorder.dragging === index && "opacity-40",
                    )}
                  >
                    <GripVertical className="size-4 shrink-0 cursor-grab text-zinc-300" aria-hidden />
                    <span className="w-16 shrink-0 text-xs text-zinc-500 tabular-nums">{item.kind !== "header" && times[index] ? formatClock(times[index]) : ""}</span>
                    <div className="min-w-0 flex-1">
                      {item.kind === "header" ? (
                        <p className="text-xs font-semibold tracking-wide text-zinc-600 uppercase dark:text-zinc-300">{item.title}</p>
                      ) : (
                        <>
                          <p className="flex items-center gap-2 text-sm font-medium">
                            <KindIcon kind={item.kind} className="size-3.5" />
                            {item.title}
                          </p>
                          <p className="text-xs text-zinc-500">{[personName(item.responsibleMemberId) ?? item.responsibleText, teamName(item.teamId)].filter(Boolean).join(" · ")}</p>
                        </>
                      )}
                    </div>
                    {item.durationMinutes && item.kind !== "header" && <span className="text-xs text-zinc-500 tabular-nums">{item.durationMinutes} min</span>}
                    <div className="flex opacity-60 group-hover:opacity-100">
                      <IconButton label="Move up" className="size-7" disabled={index === 0} onClick={() => reorder.move(index, index - 1)}>
                        <ArrowUp className="size-3.5" />
                      </IconButton>
                      <IconButton label="Move down" className="size-7" disabled={index === state.items.length - 1} onClick={() => reorder.move(index, index + 1)}>
                        <ArrowDown className="size-3.5" />
                      </IconButton>
                      <IconButton label={`Edit ${item.title}`} className="size-7" onClick={() => setEditing({ index, draft: item })}>
                        <Pencil className="size-3.5" />
                      </IconButton>
                      <IconButton label={`Remove ${item.title}`} className="size-7" onClick={() => update({ items: state.items.filter((_, i) => i !== index) })}>
                        <Trash2 className="size-3.5" />
                      </IconButton>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            <div className="flex flex-wrap gap-2 border-t border-zinc-100 px-4 py-3 dark:border-zinc-800">
              <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setEditing({ index: null, draft: emptyDraft("item") })}>Item</Button>
              <Button size="sm" icon={<Music className="size-3.5" />} onClick={() => setEditing({ index: null, draft: { ...emptyDraft("song"), title: "Song" } })}>Song slot</Button>
              <Button size="sm" icon={<Heading className="size-3.5" />} onClick={() => setEditing({ index: null, draft: emptyDraft("header") })}>Section</Button>
            </div>
          </Card>
        </div>
        <Card>
          <CardHeader title="Volunteer positions" description="Open slots added to each new service" />
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {state.positions.map((p, index) => (
              <li key={p.id} className="grid grid-cols-[1fr_3.5rem_auto] items-center gap-2 px-4 py-2">
                <Input
                  aria-label="Position"
                  value={p.name}
                  placeholder="Position"
                  onChange={(e) => update({ positions: state.positions.map((x, i) => (i === index ? { ...x, name: e.target.value } : x)) })}
                />
                <Input
                  aria-label="How many"
                  title="How many"
                  inputMode="numeric"
                  value={p.quantity}
                  onChange={(e) => update({ positions: state.positions.map((x, i) => (i === index ? { ...x, quantity: e.target.value.replace(/\D/g, "") } : x)) })}
                />
                <IconButton label={`Remove ${p.name}`} onClick={() => update({ positions: state.positions.filter((_, i) => i !== index) })}>
                  <X className="size-4" />
                </IconButton>
                <Select
                  aria-label="Team"
                  className="col-span-2 h-8 text-[13px]"
                  value={p.teamId}
                  onChange={(e) => update({ positions: state.positions.map((x, i) => (i === index ? { ...x, teamId: e.target.value } : x)) })}
                >
                  <option value="">No team</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </Select>
              </li>
            ))}
          </ul>
          <div className="border-t border-zinc-100 px-4 py-3 dark:border-zinc-800">
            <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => update({ positions: [...state.positions, { id: localId(), teamId: "", name: "", quantity: "1" }] })}>
              Add position
            </Button>
            <p className="mt-2 text-xs text-zinc-500">e.g. Greeter ×2, Nursery (0–2) ×2, Children's Church teacher, Sound, Vocals ×3</p>
          </div>
        </Card>
      </div>
      {editing && (
        <ItemDialog
          open
          onClose={() => setEditing(null)}
          initial={editing.draft}
          people={people}
          teams={teams}
          withSongs={false}
          saving={false}
          onSave={async (d) => {
            const items = [...state.items];
            if (editing.index === null) items.push({ ...d, id: localId() });
            else items[editing.index] = { ...d, id: items[editing.index]!.id };
            update({ items });
          }}
        />
      )}
      {state.defaultTime && total > 0 && <p className="mt-4 text-xs text-zinc-500">Ends about {formatClock(addMinutes(state.defaultTime, total))}.</p>}
    </>
  );
}
