/**
 * Service planning & volunteer scheduling: shared by the staff routes
 * (routes/services.ts), the member app (routes/serving.ts) and the reminder job.
 */
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, max, sql } from "drizzle-orm";
import { ASSIGNMENT_STATUS_LABELS } from "@shared/constants";
import type { Assignment, ServiceItem, ServiceSummary, Song } from "@shared/schemas";
import { hashToken, newToken } from "../auth/crypto";
import type { Db } from "../db/client";
import {
  blockouts,
  members,
  serviceAssignments,
  serviceItems,
  services,
  serviceTemplates,
  songs,
  teams,
  users,
} from "../db/schema";
import { env } from "../env";
import { churchClock, serviceDate } from "./church-time";
import { notFound } from "./errors";
import type { AppDeps } from "./router";
import { personRef } from "./serializers";

type MemberRow = typeof members.$inferSelect;
type TeamRow = typeof teams.$inferSelect;
type SongRow = typeof songs.$inferSelect;
type AssignmentRow = typeof serviceAssignments.$inferSelect;
type ServiceRow = typeof services.$inferSelect;

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const teamRef = (t: TeamRow | null) => (t ? { id: t.id, name: t.name } : null);

export const today = () => serviceDate();

/** YYYY-MM-DD plus n days. */
export function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "Sunday, December 14" (and the time, if there is one). */
export function formatServiceDate(date: string, time?: string | null) {
  const day = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  if (!time) return day;
  const [h, m] = time.split(":").map(Number) as [number, number];
  const clock = `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  return `${day} at ${clock}`;
}

// ------------------------------------------------------------------- songs

type Usage = { lastUsed: string | null; nextUse: string | null; timesUsed: number };

/** When each song was last / next used, and how often in the past year. */
export async function songUsage(db: Db, songIds?: number[]): Promise<Map<number, Usage>> {
  if (songIds && songIds.length === 0) return new Map();
  const now = today();
  const yearAgo = addDays(now, -365);
  const rows = await db
    .select({
      songId: serviceItems.songId,
      lastUsed: sql<string | null>`max(${services.date}) filter (where ${services.date} <= ${now})`,
      nextUse: sql<string | null>`min(${services.date}) filter (where ${services.date} > ${now})`,
      timesUsed: sql<number>`count(distinct ${services.id}) filter (where ${services.date} <= ${now} and ${services.date} > ${yearAgo})`,
    })
    .from(serviceItems)
    .innerJoin(services, eq(services.id, serviceItems.serviceId))
    .where(and(isNotNull(serviceItems.songId), songIds ? inArray(serviceItems.songId, songIds) : undefined))
    .groupBy(serviceItems.songId);
  return new Map(rows.map((r) => [r.songId!, { lastUsed: r.lastUsed, nextUse: r.nextUse, timesUsed: Number(r.timesUsed) }]));
}

export function serializeSong(s: SongRow, usage?: Usage): Song {
  return {
    id: s.id,
    title: s.title,
    author: s.author,
    ccliNumber: s.ccliNumber,
    defaultKey: s.defaultKey,
    bpm: s.bpm,
    themes: s.themes,
    chartUrl: s.chartUrl,
    lyricsUrl: s.lyricsUrl,
    youtubeUrl: s.youtubeUrl,
    loopUrl: s.loopUrl,
    durationSeconds: s.durationSeconds,
    notes: s.notes,
    archived: s.archived,
    lastUsed: usage?.lastUsed ?? null,
    nextUse: usage?.nextUse ?? null,
    timesUsed: usage?.timesUsed ?? 0,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

// ---------------------------------------------------------------- services

type ItemRow = typeof serviceItems.$inferSelect & { team: TeamRow | null; responsible: MemberRow | null; song: SongRow | null };
type AssignmentWith = AssignmentRow & { team: TeamRow | null; member: MemberRow | null };

export function serializeItem(i: ItemRow): ServiceItem {
  return {
    id: i.id,
    position: i.position,
    kind: i.kind,
    title: i.title,
    durationMinutes: i.durationMinutes,
    team: teamRef(i.team),
    responsible: i.responsible ? personRef(i.responsible) : null,
    responsibleText: i.responsibleText,
    song: i.song
      ? {
          id: i.song.id,
          title: i.song.title,
          author: i.song.author,
          ccliNumber: i.song.ccliNumber,
          defaultKey: i.song.defaultKey,
          chartUrl: i.song.chartUrl,
          lyricsUrl: i.song.lyricsUrl,
          youtubeUrl: i.song.youtubeUrl,
          loopUrl: i.song.loopUrl,
          durationSeconds: i.song.durationSeconds,
        }
      : null,
    songKey: i.songKey,
    notes: i.notes,
  };
}

/**
 * Reasons a person may not be a good fit for an assignment: they blocked out
 * the date, or they already have another position on the same service.
 */
export async function assignmentConflicts(db: Db, rows: { id: number; serviceId: number; memberId: number | null; date: string }[]) {
  const result = new Map<number, string[]>();
  const assigned = rows.filter((r) => r.memberId);
  if (assigned.length === 0) return result;
  const memberIds = [...new Set(assigned.map((r) => r.memberId!))];
  const dates = assigned.map((r) => r.date).sort();
  const away = await db
    .select()
    .from(blockouts)
    .where(and(inArray(blockouts.memberId, memberIds), lte(blockouts.startDate, dates.at(-1)!), gte(blockouts.endDate, dates[0]!)));

  const perService = new Map<string, number>();
  for (const r of assigned) perService.set(`${r.serviceId}:${r.memberId}`, (perService.get(`${r.serviceId}:${r.memberId}`) ?? 0) + 1);

  for (const r of assigned) {
    const reasons: string[] = [];
    const block = away.find((b) => b.memberId === r.memberId && b.startDate <= r.date && b.endDate >= r.date);
    if (block) reasons.push(block.note ? `Away: ${block.note}` : "Blocked out this date");
    if ((perService.get(`${r.serviceId}:${r.memberId}`) ?? 0) > 1) reasons.push("Also serving another position this service");
    if (reasons.length) result.set(r.id, reasons);
  }
  return result;
}

export function serializeAssignment(a: AssignmentWith, conflicts: string[] = []): Assignment {
  return {
    id: a.id,
    serviceId: a.serviceId,
    team: teamRef(a.team),
    positionName: a.positionName,
    member: a.member ? personRef(a.member) : null,
    status: a.status,
    notifiedAt: iso(a.notifiedAt),
    respondedAt: iso(a.respondedAt),
    declineNote: a.declineNote,
    conflicts,
  };
}

function staffing(assignments: AssignmentRow[]) {
  return {
    slots: assignments.length,
    filled: assignments.filter((a) => a.memberId && a.status !== "declined").length,
    accepted: assignments.filter((a) => a.memberId && a.status === "accepted").length,
    declined: assignments.filter((a) => a.memberId && a.status === "declined").length,
  };
}

export function serviceSummary(s: ServiceRow, assignments: AssignmentRow[]): ServiceSummary {
  return {
    id: s.id,
    date: s.date,
    time: s.time,
    title: s.title,
    status: s.status,
    sermonTitle: s.sermonTitle,
    scripture: s.scripture,
    seriesName: s.seriesName,
    templateId: s.templateId,
    staffing: staffing(assignments),
  };
}

const assignmentOrder = [asc(serviceAssignments.sortOrder), asc(serviceAssignments.id)];

/** Services in a date range with their volunteer slots (and conflicts), oldest first. */
export async function loadSchedule(db: Db, { from, to, teamId }: { from: string; to: string; teamId?: number }) {
  const rows = await db.query.services.findMany({
    where: and(gte(services.date, from), lte(services.date, to)),
    orderBy: [asc(services.date), asc(services.time), asc(services.id)],
    with: {
      assignments: {
        where: teamId ? eq(serviceAssignments.teamId, teamId) : undefined,
        with: { team: true, member: true },
        orderBy: assignmentOrder,
      },
    },
  });
  const conflicts = await assignmentConflicts(
    db,
    rows.flatMap((s) => s.assignments.map((a) => ({ id: a.id, serviceId: s.id, memberId: a.memberId, date: s.date }))),
  );
  return rows.map((s) => ({ service: s, assignments: s.assignments.map((a) => serializeAssignment(a, conflicts.get(a.id))) }));
}

export async function loadService(db: Db, id: number) {
  const s = await db.query.services.findFirst({
    where: eq(services.id, id),
    with: {
      items: { with: { team: true, responsible: true, song: true }, orderBy: [asc(serviceItems.position), asc(serviceItems.id)] },
      assignments: { with: { team: true, member: true }, orderBy: assignmentOrder },
    },
  });
  if (!s) throw notFound("Service");
  return s;
}

export async function serializeService(db: Db, s: Awaited<ReturnType<typeof loadService>>) {
  const conflicts = await assignmentConflicts(
    db,
    s.assignments.map((a) => ({ id: a.id, serviceId: s.id, memberId: a.memberId, date: s.date })),
  );
  return {
    ...serviceSummary(s, s.assignments),
    notes: s.notes,
    publishedAt: iso(s.publishedAt),
    items: s.items.map(serializeItem),
    assignments: s.assignments.map((a) => serializeAssignment(a, conflicts.get(a.id))),
  };
}

/** Creates a service, copying the template's order of service and open positions. Edits never flow back to the template. */
export async function createService(
  db: Db,
  input: {
    date: string;
    time?: string | null;
    title?: string | null;
    templateId?: number | null;
    sermonTitle?: string | null;
    scripture?: string | null;
    seriesName?: string | null;
    notes?: string | null;
  },
) {
  const template = input.templateId
    ? await db.query.serviceTemplates.findFirst({
        where: eq(serviceTemplates.id, input.templateId),
        with: { items: true, positions: true },
      })
    : null;
  if (input.templateId && !template) throw notFound("Template");

  return db.transaction(async (tx) => {
    const [service] = await tx
      .insert(services)
      .values({
        date: input.date,
        time: input.time ?? template?.defaultTime ?? null,
        title: input.title ?? template?.name ?? "Service",
        templateId: template?.id ?? null,
        sermonTitle: input.sermonTitle ?? null,
        scripture: input.scripture ?? null,
        seriesName: input.seriesName ?? null,
        notes: input.notes ?? null,
      })
      .returning();
    if (template) {
      const items = [...template.items].sort((a, b) => a.position - b.position);
      if (items.length) {
        await tx.insert(serviceItems).values(
          items.map((it, i) => ({
            serviceId: service!.id,
            position: i,
            kind: it.kind,
            title: it.title,
            durationMinutes: it.durationMinutes,
            teamId: it.teamId,
            responsibleMemberId: it.defaultMemberId,
            responsibleText: it.responsibleText,
            notes: it.notes,
          })),
        );
      }
      const slots = [...template.positions]
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
        .flatMap((p) => Array.from({ length: p.quantity }, () => ({ teamId: p.teamId, positionName: p.name })));
      if (slots.length) {
        await tx.insert(serviceAssignments).values(slots.map((s, i) => ({ ...s, serviceId: service!.id, sortOrder: i })));
      }
    }
    return service!;
  });
}

// ------------------------------------------------------------ assignments

export async function nextSortOrder(db: Db, serviceId: number) {
  const [row] = await db
    .select({ max: max(serviceAssignments.sortOrder) })
    .from(serviceAssignments)
    .where(eq(serviceAssignments.serviceId, serviceId));
  return (row?.max ?? -1) + 1;
}

/** Fields that reset when someone new is put in a slot. */
export const freshAssignment = {
  status: "pending" as const,
  responseTokenHash: null,
  notifiedAt: null,
  respondedAt: null,
  reminderSentAt: null,
  declineNote: null,
};

const respondUrl = (token: string) => `${env.appUrl}/s/${token}`;

/**
 * Emails a volunteer asking them to confirm, with accept/decline links that
 * need no sign-in. A fresh link is made each time, which retires the old one.
 */
export async function sendAssignmentRequest(deps: Pick<AppDeps, "db" | "mailer">, assignmentId: number) {
  const { db, mailer } = deps;
  const a = await db.query.serviceAssignments.findFirst({
    where: eq(serviceAssignments.id, assignmentId),
    with: { member: true, service: true, team: true },
  });
  if (!a?.member || a.service.status !== "published") return false;
  if (a.service.date < today()) return false;
  const token = newToken();
  await db
    .update(serviceAssignments)
    .set({ responseTokenHash: hashToken(token), notifiedAt: new Date() })
    .where(eq(serviceAssignments.id, a.id));
  if (!a.member.email) return false;
  const when = formatServiceDate(a.service.date, a.service.time);
  const position = a.team ? `${a.positionName} (${a.team.name})` : a.positionName;
  await mailer({
    to: a.member.email,
    subject: `Can you serve ${when.split(" at ")[0]}? ${a.positionName}`,
    text: [
      `Hi ${a.member.firstName},`,
      "",
      `You've been scheduled to serve at FBC Enumclaw:`,
      "",
      `  ${position}`,
      `  ${a.service.title}, ${when}`,
      "",
      `Please let us know if you can make it:`,
      `  Yes, I can serve: ${respondUrl(token)}?r=accept`,
      `  I can't make it:  ${respondUrl(token)}?r=decline`,
      "",
      "You can also answer in the FBC app under Serving. Thank you for serving!",
    ].join("\n"),
  });
  return true;
}

/** Records a volunteer's answer. They can change their mind until the service. */
export async function recordResponse(
  deps: Pick<AppDeps, "db" | "mailer">,
  assignment: AssignmentRow,
  response: "accept" | "decline",
  note: string | null,
) {
  const status = response === "accept" ? "accepted" : "declined";
  const [updated] = await deps.db
    .update(serviceAssignments)
    .set({ status, respondedAt: new Date(), declineNote: status === "declined" ? note : null })
    .where(eq(serviceAssignments.id, assignment.id))
    .returning();
  if (status === "declined" && assignment.status !== "declined") await notifyDecline(deps, assignment.id);
  return updated!;
}

/** Tells the team's leader (or, with no leader, the admins) that a slot needs someone. */
async function notifyDecline(deps: Pick<AppDeps, "db" | "mailer">, assignmentId: number) {
  const a = await deps.db.query.serviceAssignments.findFirst({
    where: eq(serviceAssignments.id, assignmentId),
    with: { member: true, service: true, team: { with: { leader: true } } },
  });
  if (!a) return;
  let to = a.team?.leader?.email ? [a.team.leader.email] : [];
  if (to.length === 0) {
    const admins = await deps.db
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.role, "admin"), eq(users.status, "active"), isNotNull(users.email)));
    to = admins.map((u) => u.email!);
  }
  const who = a.member ? `${a.member.firstName} ${a.member.lastName}` : "Someone";
  const when = formatServiceDate(a.service.date, a.service.time);
  for (const address of to) {
    await deps.mailer({
      to: address,
      subject: `Needs a replacement: ${a.positionName}, ${when.split(" at ")[0]}`,
      text: [
        `${who} can't serve as ${a.positionName}${a.team ? ` (${a.team.name})` : ""} on ${when}.`,
        a.declineNote ? `Their note: "${a.declineNote}"` : "",
        "",
        `Find someone else: ${env.appUrl}/services/${a.serviceId}`,
      ]
        .filter((l, i) => l || i !== 1)
        .join("\n"),
    });
  }
}

/** Looks up an assignment from the token in an email link; only works until the service has happened. */
export async function findByToken(db: Db, token: string) {
  const a = await db.query.serviceAssignments.findFirst({
    where: eq(serviceAssignments.responseTokenHash, hashToken(token)),
    with: { member: true, service: true, team: true },
  });
  if (!a?.member || a.service.date < today()) return null;
  return a;
}

// ---------------------------------------------------------------- reminders

/**
 * Midweek reminders for the coming Sunday: "see you Sunday" for people who
 * accepted, a nudge for people who haven't answered. Each assignment is claimed
 * before its email goes out, so overlapping runs never send twice.
 */
export async function runServingReminders(deps: Pick<AppDeps, "db" | "mailer">, now = new Date()) {
  const clock = churchClock(now);
  // Wednesday (3) from 9am, through Saturday, catches anything not yet reminded.
  if (clock.weekday < 3 || (clock.weekday === 3 && clock.hour < 9)) return 0;
  const through = addDays(clock.date, 6 - clock.weekday + 1); // through the coming Sunday
  const due = await deps.db
    .select({ id: serviceAssignments.id })
    .from(serviceAssignments)
    .innerJoin(services, eq(services.id, serviceAssignments.serviceId))
    .where(
      and(
        eq(services.status, "published"),
        gte(services.date, clock.date),
        lte(services.date, through),
        isNotNull(serviceAssignments.memberId),
        isNull(serviceAssignments.reminderSentAt),
        inArray(serviceAssignments.status, ["pending", "accepted"]),
      ),
    );
  let sent = 0;
  for (const { id } of due) {
    const [claimed] = await deps.db
      .update(serviceAssignments)
      .set({ reminderSentAt: new Date() })
      .where(and(eq(serviceAssignments.id, id), isNull(serviceAssignments.reminderSentAt)))
      .returning({ id: serviceAssignments.id });
    if (!claimed) continue;
    try {
      if (await sendReminder(deps, id)) sent++;
    } catch (err) {
      console.error(`serving: reminder for assignment ${id} failed`, err);
    }
  }
  return sent;
}

async function sendReminder(deps: Pick<AppDeps, "db" | "mailer">, id: number) {
  const a = await deps.db.query.serviceAssignments.findFirst({
    where: eq(serviceAssignments.id, id),
    with: { member: true, service: true, team: true },
  });
  if (!a?.member?.email) return false;
  const when = formatServiceDate(a.service.date, a.service.time);
  if (a.status === "accepted") {
    await deps.mailer({
      to: a.member.email,
      subject: `See you ${when.split(",")[0]}: ${a.positionName}`,
      text: [
        `Hi ${a.member.firstName},`,
        "",
        `Just a reminder that you're serving as ${a.positionName}${a.team ? ` (${a.team.name})` : ""} on ${when}.`,
        "",
        "Something came up? Let us know in the FBC app under Serving so we can find a replacement.",
        "Thank you for serving!",
      ].join("\n"),
    });
    return true;
  }
  // Still waiting on an answer: send a fresh request (which carries new links).
  const token = newToken();
  await deps.db.update(serviceAssignments).set({ responseTokenHash: hashToken(token), notifiedAt: new Date() }).where(eq(serviceAssignments.id, id));
  await deps.mailer({
    to: a.member.email,
    subject: `Reminder: can you serve ${when.split(" at ")[0]}?`,
    text: [
      `Hi ${a.member.firstName},`,
      "",
      `We haven't heard back yet. You're scheduled as ${a.positionName}${a.team ? ` (${a.team.name})` : ""} on ${when}.`,
      "",
      `  Yes, I can serve: ${respondUrl(token)}?r=accept`,
      `  I can't make it:  ${respondUrl(token)}?r=decline`,
    ].join("\n"),
  });
  return true;
}

export function startServingReminders(deps: AppDeps) {
  const tick = () => runServingReminders(deps).catch((err) => console.error("serving: reminder run failed", err));
  void tick();
  setInterval(tick, 15 * 60 * 1000).unref();
}

export const statusLabel = (s: keyof typeof ASSIGNMENT_STATUS_LABELS) => ASSIGNMENT_STATUS_LABELS[s];
