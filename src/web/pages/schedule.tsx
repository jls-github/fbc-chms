import clsx from "clsx";
import { AlertTriangle, CalendarDays, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { ASSIGNMENT_STATUS_LABELS, type AssignmentStatus } from "@shared/constants";
import type { Assignment, PersonRef, ScheduleResponse, Team } from "@shared/schemas";
import { Badge, Button, Card, EmptyState, ErrorNotice, Field, LoadingPage, Modal, PageHeader, PersonPicker, Segmented, Select, useToast } from "../components/ui";
import { errorMessage } from "../lib/api";
import { formatDay, fullName, todayIso } from "../lib/format";
import { useAssignmentActions, useMembers, useSchedule, useTeams } from "../lib/queries";
import { AssignmentStatusChip, longDate, peopleForTeam } from "./services";

type ScheduledService = ScheduleResponse["services"][number];
type Row = { key: string; team: { id: number; name: string } | null; positionName: string; nth: number };

const addDaysLocal = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d + n).toLocaleDateString("en-CA");
};

/**
 * One row per position (repeated positions like "Nursery ×2" get a row each),
 * one column per service, so gaps and declines stand out across the weeks.
 */
function buildRows(services: ScheduledService[]) {
  const rows = new Map<string, Row>();
  const cells = new Map<string, Assignment>();
  for (const s of services) {
    const seen = new Map<string, number>();
    for (const a of s.assignments) {
      const base = `${a.team?.id ?? 0}|${a.positionName}`;
      const nth = (seen.get(base) ?? 0) + 1;
      seen.set(base, nth);
      const key = `${base}|${nth}`;
      if (!rows.has(key)) rows.set(key, { key, team: a.team, positionName: a.positionName, nth });
      cells.set(`${key}@${s.id}`, a);
    }
  }
  const sorted = [...rows.values()].sort(
    (a, b) => (a.team?.name ?? "~").localeCompare(b.team?.name ?? "~"),
  );
  return { rows: sorted, cells };
}

const CELL_STYLES: Record<AssignmentStatus, string> = {
  pending: "bg-zinc-50 text-zinc-800 ring-zinc-200 dark:bg-zinc-800/60 dark:text-zinc-200 dark:ring-zinc-700",
  accepted: "bg-emerald-50 text-emerald-900 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-100 dark:ring-emerald-500/30",
  declined: "bg-red-50 text-red-800 line-through ring-red-200 dark:bg-red-500/10 dark:text-red-200 dark:ring-red-500/30",
};

function CellDialog({
  service,
  assignment,
  row,
  people,
  team,
  onClose,
}: {
  service: ScheduledService;
  assignment: Assignment | null;
  row: Row;
  people: PersonRef[];
  team: Team | undefined;
  onClose: () => void;
}) {
  const actions = useAssignmentActions();
  const toast = useToast();
  const [memberId, setMemberId] = useState<number | null>(assignment?.member?.id ?? null);
  const busy = actions.add.isPending || actions.update.isPending || actions.remove.isPending;
  const others = new Set(service.assignments.filter((a) => a.id !== assignment?.id && a.member).map((a) => a.member!.id));
  const done = (msg: string) => () => {
    toast(msg);
    onClose();
  };
  const fail = (e: unknown) => toast(errorMessage(e), "error");
  const save = () => {
    if (!assignment) {
      actions.add.mutate({ serviceId: service.id, teamId: row.team?.id ?? null, positionName: row.positionName, memberId }, { onSuccess: done("Slot added"), onError: fail });
    } else if (memberId !== (assignment.member?.id ?? null)) {
      actions.update.mutate({ assignmentId: assignment.id, memberId }, { onSuccess: done(memberId && service.status === "published" ? "Saved · asked them to confirm" : "Saved"), onError: fail });
    } else onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={row.positionName}
      description={[row.team?.name, longDate(service.date)].filter(Boolean).join(" · ")}
      footer={
        <>
          {assignment && (
            <Button variant="ghost" className="mr-auto" onClick={() => actions.remove.mutate(assignment.id, { onSuccess: done("Slot removed"), onError: fail })}>
              Remove slot
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} loading={busy}>{assignment ? "Save" : "Add slot"}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Who" htmlFor="cell-who" hint={team ? `${team.name} members are listed first` : undefined}>
          <PersonPicker people={peopleForTeam(people, team)} value={memberId} onChange={setMemberId} autoFocus={!memberId} />
        </Field>
        {memberId && others.has(memberId) && (
          <p className="flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-400">
            <AlertTriangle className="size-4" aria-hidden /> Already serving another position that day.
          </p>
        )}
        {assignment?.member && memberId === assignment.member.id && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <AssignmentStatusChip status={assignment.status} />
            {assignment.declineNote && <span className="text-zinc-600 dark:text-zinc-400">"{assignment.declineNote}"</span>}
            {assignment.conflicts.map((c) => (
              <span key={c} className="flex items-center gap-1 text-amber-700 dark:text-amber-400">
                <AlertTriangle className="size-3.5" aria-hidden /> {c}
              </span>
            ))}
          </div>
        )}
        <p className="text-xs text-zinc-500">
          <Link to={`/services/${service.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">Open the full plan</Link> to record an answer or resend the email.
        </p>
      </div>
    </Modal>
  );
}

export function SchedulePage() {
  const [weeks, setWeeks] = useState<"4" | "8" | "12">("8");
  const [teamId, setTeamId] = useState("");
  const from = todayIso();
  const { data: services, isLoading, error } = useSchedule({ from, to: addDaysLocal(from, Number(weeks) * 7), teamId: teamId ? Number(teamId) : undefined });
  const { data: teams = [] } = useTeams();
  const { data: people = [] } = useMembers();
  const [open, setOpen] = useState<{ service: ScheduledService; row: Row; assignment: Assignment | null } | null>(null);
  const grid = useMemo(() => buildRows(services ?? []), [services]);

  // Serving counts help spread the load ("who hasn't served in a while?").
  const load = useMemo(() => {
    const counts = new Map<number, number>();
    for (const s of services ?? []) for (const a of s.assignments) if (a.member && a.status !== "declined") counts.set(a.member.id, (counts.get(a.member.id) ?? 0) + 1);
    return counts;
  }, [services]);

  return (
    <>
      <PageHeader
        title="Schedule"
        description="Who's serving across the next few weeks. Click a cell to fill or change it."
        actions={
          <>
            <Select aria-label="Team" value={teamId} onChange={(e) => setTeamId(e.target.value)} className="w-44">
              <option value="">All teams</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </Select>
            <Segmented
              label="Weeks"
              value={weeks}
              onChange={setWeeks}
              options={[
                { value: "4", label: "4 wks" },
                { value: "8", label: "8 wks" },
                { value: "12", label: "12 wks" },
              ]}
            />
          </>
        }
      />
      <div className="mb-3 flex flex-wrap gap-3 text-xs text-zinc-500">
        {(["accepted", "pending", "declined"] as const).map((s) => (
          <span key={s} className="flex items-center gap-1.5">
            <span className={clsx("size-3 rounded ring-1", CELL_STYLES[s])} /> {ASSIGNMENT_STATUS_LABELS[s]}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <span className="size-3 rounded border border-dashed border-amber-400" /> Open
        </span>
        <span className="flex items-center gap-1.5">
          <AlertTriangle className="size-3.5 text-amber-500" /> Blocked out or double-booked
        </span>
      </div>
      {isLoading ? (
        <LoadingPage />
      ) : error || !services ? (
        <ErrorNotice error={error} />
      ) : services.length === 0 ? (
        <Card>
          <EmptyState
            icon={<CalendarDays className="size-5" />}
            title="No services in this range"
            action={<Link to="/services" className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">Plan some services</Link>}
          />
        </Card>
      ) : grid.rows.length === 0 ? (
        <Card>
          <EmptyState icon={<CalendarDays className="size-5" />} title="No volunteer slots yet" description="Add positions to your service templates or to each service." />
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 min-w-44 border-b border-zinc-200 bg-white px-4 py-2 text-left text-xs font-medium text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900">
                  Position
                </th>
                {services.map((s) => (
                  <th key={s.id} className="min-w-32 border-b border-zinc-200 px-2 py-2 text-left font-normal dark:border-zinc-800">
                    <Link to={`/services/${s.id}`} className="block hover:text-brand-700 dark:hover:text-brand-300">
                      <span className="block text-xs font-semibold">{formatDay(s.date, { weekday: "short", month: "short", day: "numeric" })}</span>
                      <span className="flex items-center gap-1 truncate text-xs text-zinc-500">
                        {s.title}
                        {s.status === "draft" && <Badge className="px-1 py-0 text-[10px]">Draft</Badge>}
                      </span>
                    </Link>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.rows.map((row, i) => {
                const newTeam = i === 0 || grid.rows[i - 1]!.team?.id !== row.team?.id;
                return (
                  <tr key={row.key}>
                    <th
                      scope="row"
                      className={clsx(
                        "sticky left-0 z-10 bg-white px-4 py-1 text-left font-normal dark:bg-zinc-900",
                        newTeam && "border-t border-zinc-200 dark:border-zinc-800",
                      )}
                    >
                      {newTeam && <span className="block pt-1 text-[11px] font-semibold tracking-wide text-zinc-500 uppercase">{row.team?.name ?? "Other"}</span>}
                      <span className="text-[13px]">{row.positionName}</span>
                    </th>
                    {services.map((s) => {
                      const a = grid.cells.get(`${row.key}@${s.id}`) ?? null;
                      return (
                        <td key={s.id} className={clsx("px-1 py-1", newTeam && "border-t border-zinc-200 dark:border-zinc-800")}>
                          <button
                            type="button"
                            onClick={() => setOpen({ service: s, row, assignment: a })}
                            title={a?.member ? `${fullName(a.member)} · ${ASSIGNMENT_STATUS_LABELS[a.status]}${a.conflicts.length ? `\n${a.conflicts.join("\n")}` : ""}` : undefined}
                            className={clsx(
                              "flex h-8 w-full items-center gap-1 rounded-md px-2 text-left text-[13px] ring-1 ring-inset",
                              a?.member
                                ? CELL_STYLES[a.status]
                                : a
                                  ? "border border-dashed border-amber-400 text-amber-700 ring-transparent hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-500/10"
                                  : "text-zinc-300 ring-transparent hover:bg-zinc-50 hover:text-zinc-500 dark:text-zinc-700 dark:hover:bg-zinc-800",
                            )}
                          >
                            {a?.member ? (
                              <>
                                <span className="truncate">
                                  {a.member.firstName} {a.member.lastName[0]}.
                                </span>
                                {a.conflicts.length > 0 && <AlertTriangle className="ml-auto size-3.5 shrink-0 text-amber-500" aria-label={a.conflicts.join(", ")} />}
                              </>
                            ) : a ? (
                              "Open"
                            ) : (
                              <Plus className="size-3.5" aria-label="Add this slot" />
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      {load.size > 0 && (
        <p className="mt-3 text-xs text-zinc-500">
          Serving most in this range:{" "}
          {[...load.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([id, n]) => {
              const p = people.find((x) => x.id === id);
              return p ? `${fullName(p)} (${n})` : null;
            })
            .filter(Boolean)
            .join(", ")}
        </p>
      )}
      {open && (
        <CellDialog
          key={`${open.service.id}-${open.row.key}`}
          service={open.service}
          row={open.row}
          assignment={open.assignment}
          people={people}
          team={teams.find((t) => t.id === open.row.team?.id)}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
