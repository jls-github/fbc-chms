import { createRoute } from "@hono/zod-openapi";
import { and, asc, eq, gte, inArray, lte, max } from "drizzle-orm";
import { z } from "zod";
import {
  Assignment,
  AssignmentInput,
  AssignmentPatch,
  IdParam,
  ReorderInput,
  SaveAsTemplateInput,
  ScheduleResponse,
  Service,
  ServiceBatchInput,
  ServiceInput,
  ServiceItemInput,
  ServiceItemPatch,
  ServiceListQuery,
  ServicePatch,
  ServiceSummary,
  ServiceTemplate,
} from "@shared/schemas";
import type { Db } from "../db/client";
import { members, serviceAssignments, serviceItems, services, serviceTemplates, songs, teams } from "../db/schema";
import { ApiError, notFound } from "../lib/errors";
import { songMinutes } from "../lib/loop";
import { authErrors, jsonBody, jsonContent, noContent, notFoundError, security, validationError } from "../lib/openapi";
import { createRouter, type AppDeps } from "../lib/router";
import {
  addDays,
  createService,
  freshAssignment,
  loadSchedule,
  loadService,
  nextSortOrder,
  sendAssignmentRequest,
  serializeService,
  serviceSummary,
  today,
} from "../lib/services";
import { createTemplate } from "./service-templates";

const tags = ["Services"];
const Envelope = z.object({ service: Service });
const ItemParam = z.object({ id: z.coerce.number().int().positive(), itemId: z.coerce.number().int().positive() });
const conflict = { 409: jsonContent(z.object({ error: z.object({ message: z.string() }) }), "Conflict") } as const;

export async function serviceResponse(db: Db, id: number) {
  return serializeService(db, await loadService(db, id));
}

async function assertExists(db: Db, table: typeof teams | typeof members | typeof songs, id: number | null | undefined, what: string) {
  if (!id) return;
  const [row] = await db.select({ id: table.id }).from(table).where(eq(table.id, id));
  if (!row) throw new ApiError(422, "Please fix the highlighted fields.", { [`${what}Id`]: [`That ${what} doesn't exist`] });
}

async function assertService(db: Db, id: number) {
  const [row] = await db.select().from(services).where(eq(services.id, id));
  if (!row) throw notFound("Service");
  return row;
}

// ------------------------------------------------- shared with the member app

/** A song's planned minutes (its length rounded up), for an item that picks it without giving minutes. */
async function songLengthMinutes(db: Db, songId: number | null | undefined) {
  if (!songId) return null;
  const [song] = await db.select({ seconds: songs.durationSeconds }).from(songs).where(eq(songs.id, songId));
  return songMinutes(song?.seconds);
}

export async function addItem(db: Db, serviceId: number, input: z.output<typeof ServiceItemInput>) {
  await assertService(db, serviceId);
  await assertExists(db, teams, input.teamId, "team");
  await assertExists(db, members, input.responsibleMemberId, "member");
  await assertExists(db, songs, input.songId, "song");
  const durationMinutes = input.durationMinutes ?? (await songLengthMinutes(db, input.songId));
  const [row] = await db.select({ max: max(serviceItems.position) }).from(serviceItems).where(eq(serviceItems.serviceId, serviceId));
  await db.insert(serviceItems).values({ ...input, durationMinutes, serviceId, position: (row?.max ?? -1) + 1 });
}

export async function updateItem(db: Db, serviceId: number, itemId: number, input: z.output<typeof ServiceItemPatch>) {
  await assertExists(db, teams, input.teamId, "team");
  await assertExists(db, members, input.responsibleMemberId, "member");
  await assertExists(db, songs, input.songId, "song");
  // Picking a song fills in its title (and key) unless they were given too,
  // and its minutes from the song's length unless minutes were given.
  const values = { ...input };
  if (input.songId && !input.title) {
    const [song] = await db.select().from(songs).where(eq(songs.id, input.songId));
    values.title = song!.title;
    if (input.songKey === undefined) values.songKey = song!.defaultKey;
  }
  if (input.songId && input.durationMinutes == null) {
    const minutes = await songLengthMinutes(db, input.songId);
    if (minutes) values.durationMinutes = minutes;
  }
  if (Object.keys(values).length === 0) return;
  const updated = await db
    .update(serviceItems)
    .set(values)
    .where(and(eq(serviceItems.id, itemId), eq(serviceItems.serviceId, serviceId)))
    .returning({ id: serviceItems.id });
  if (updated.length === 0) throw notFound("Item");
}

export async function addAssignment(deps: Pick<AppDeps, "db" | "mailer">, serviceId: number, input: z.output<typeof AssignmentInput>) {
  const { db } = deps;
  await assertService(db, serviceId);
  await assertExists(db, teams, input.teamId, "team");
  await assertExists(db, members, input.memberId, "member");
  const [row] = await db
    .insert(serviceAssignments)
    .values({ ...input, serviceId, sortOrder: await nextSortOrder(db, serviceId) })
    .returning({ id: serviceAssignments.id });
  if (input.memberId) await sendAssignmentRequest(deps, row!.id);
  return row!.id;
}

export async function updateAssignment(
  deps: Pick<AppDeps, "db" | "mailer">,
  assignment: typeof serviceAssignments.$inferSelect,
  input: z.output<typeof AssignmentPatch>,
) {
  const { db } = deps;
  await assertExists(db, teams, input.teamId, "team");
  await assertExists(db, members, input.memberId, "member");
  const changedPerson = input.memberId !== undefined && input.memberId !== assignment.memberId;
  const values: Partial<typeof serviceAssignments.$inferInsert> = { ...input };
  if (changedPerson) Object.assign(values, freshAssignment, input.status ? { status: input.status } : {});
  if (input.status && input.status !== assignment.status) {
    values.respondedAt = input.status === "pending" ? null : new Date();
    if (input.status !== "declined") values.declineNote = null;
  }
  if (Object.keys(values).length) await db.update(serviceAssignments).set(values).where(eq(serviceAssignments.id, assignment.id));
  // Someone new in a slot on a published service gets asked right away.
  if (changedPerson && input.memberId && (input.status ?? "pending") === "pending") await sendAssignmentRequest(deps, assignment.id);
}

// ------------------------------------------------------------------ routes

export const serviceRoutes = createRouter()
  .openapi(
    createRoute({
      method: "get",
      path: "/services",
      tags,
      summary: "List services in a date range",
      description: "Defaults to the next 12 weeks.",
      security,
      request: { query: ServiceListQuery },
      responses: { 200: jsonContent(z.object({ services: z.array(ServiceSummary) })), ...authErrors },
    }),
    async (c) => {
      const { from = today(), to } = c.req.valid("query");
      const { db } = c.var.deps;
      const rows = await db.query.services.findMany({
        where: and(gte(services.date, from), lte(services.date, to ?? addDays(from, 84))),
        orderBy: [asc(services.date), asc(services.time), asc(services.id)],
        with: { assignments: true },
      });
      return c.json({ services: rows.map((s) => serviceSummary(s, s.assignments)) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/services",
      tags,
      summary: "Create a service",
      description: "With a template, its order of service and open volunteer positions are copied in.",
      security,
      request: jsonBody(ServiceInput),
      responses: { 201: jsonContent(Envelope, "Created"), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { db } = c.var.deps;
      const service = await createService(db, c.req.valid("json"));
      return c.json({ service: await serviceResponse(db, service.id) }, 201);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/services/batch",
      tags,
      summary: "Create a service from a template on every week in a range",
      description: "Skips dates that already have a service from the same template. At most 26 weeks at a time.",
      security,
      request: jsonBody(ServiceBatchInput),
      responses: { 201: jsonContent(z.object({ services: z.array(ServiceSummary) }), "Created"), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { templateId, from, through, weekday } = c.req.valid("json");
      const { db } = c.var.deps;
      const [template] = await db.select().from(serviceTemplates).where(eq(serviceTemplates.id, templateId));
      if (!template) throw notFound("Template");
      const dates: string[] = [];
      let d = from;
      while (new Date(`${d}T00:00:00Z`).getUTCDay() !== weekday) d = addDays(d, 1);
      for (; d <= through; d = addDays(d, 7)) dates.push(d);
      if (dates.length > 26) throw new ApiError(422, "That's more than 26 weeks. Please pick a shorter range.", { through: ["At most 26 weeks"] });
      const taken = new Set(
        (await db.select({ date: services.date }).from(services).where(and(eq(services.templateId, templateId), inArray(services.date, dates.length ? dates : [""])))).map(
          (r) => r.date,
        ),
      );
      const created = [];
      for (const date of dates.filter((x) => !taken.has(x))) created.push(await createService(db, { date, templateId }));
      const withSlots = await db.query.services.findMany({
        where: inArray(services.id, created.length ? created.map((s) => s.id) : [0]),
        with: { assignments: true },
        orderBy: asc(services.date),
      });
      return c.json({ services: withSlots.map((s) => serviceSummary(s, s.assignments)) }, 201);
    },
  )
  .openapi(
    createRoute({
      method: "get",
      path: "/schedule",
      tags,
      summary: "Volunteer schedule across several services",
      description: "Every slot on every service in the range (defaults to the next 8 weeks), optionally for one team, with conflicts flagged.",
      security,
      request: { query: ServiceListQuery },
      responses: { 200: jsonContent(ScheduleResponse), ...authErrors },
    }),
    async (c) => {
      const { from = today(), to, teamId } = c.req.valid("query");
      const rows = await loadSchedule(c.var.deps.db, { from, to: to ?? addDays(from, 56), teamId });
      return c.json({ services: rows.map(({ service, assignments }) => ({ ...serviceSummary(service, service.assignments), assignments })) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "get",
      path: "/services/{id}",
      tags,
      summary: "Get a service plan",
      security,
      request: { params: IdParam },
      responses: { 200: jsonContent(Envelope), ...authErrors, ...notFoundError },
    }),
    async (c) => c.json({ service: await serviceResponse(c.var.deps.db, c.req.valid("param").id) }, 200),
  )
  .openapi(
    createRoute({
      method: "patch",
      path: "/services/{id}",
      tags,
      summary: "Update a service's details",
      security,
      request: { params: IdParam, ...jsonBody(ServicePatch) },
      responses: { 200: jsonContent(Envelope), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const input = c.req.valid("json");
      const { db } = c.var.deps;
      await assertService(db, id);
      const { title, ...rest } = input;
      const values = { ...rest, ...(title !== undefined ? { title: title ?? "Service" } : {}) };
      if (Object.keys(values).length) await db.update(services).set(values).where(eq(services.id, id));
      return c.json({ service: await serviceResponse(db, id) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "delete",
      path: "/services/{id}",
      tags,
      summary: "Delete a service",
      security,
      request: { params: IdParam },
      responses: { ...noContent, ...authErrors, ...notFoundError },
    }),
    async (c) => {
      const deleted = await c.var.deps.db.delete(services).where(eq(services.id, c.req.valid("param").id)).returning({ id: services.id });
      if (deleted.length === 0) throw notFound("Service");
      return c.body(null, 204);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/services/{id}/publish",
      tags,
      summary: "Publish a service and ask volunteers to confirm",
      description:
        "Emails everyone scheduled who hasn't been asked yet. Publishing again only emails people added since. Volunteers can then see the plan in the member app.",
      security,
      request: { params: IdParam },
      responses: { 200: jsonContent(Envelope.extend({ notified: z.number() })), ...authErrors, ...notFoundError, ...conflict },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { deps } = c.var;
      const service = await assertService(deps.db, id);
      if (service.date < today()) throw new ApiError(409, "That service has already happened.");
      if (service.status !== "published") {
        await deps.db.update(services).set({ status: "published", publishedAt: new Date() }).where(eq(services.id, id));
      }
      const unasked = await deps.db
        .select({ id: serviceAssignments.id, memberId: serviceAssignments.memberId, notifiedAt: serviceAssignments.notifiedAt, status: serviceAssignments.status })
        .from(serviceAssignments)
        .where(eq(serviceAssignments.serviceId, id));
      let notified = 0;
      for (const a of unasked) {
        if (a.memberId && !a.notifiedAt && a.status === "pending" && (await sendAssignmentRequest(deps, a.id))) notified++;
      }
      return c.json({ service: await serviceResponse(deps.db, id), notified }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/services/{id}/unpublish",
      tags,
      summary: "Move a service back to draft",
      description: "Volunteers stop seeing it in the app. Answers already given are kept.",
      security,
      request: { params: IdParam },
      responses: { 200: jsonContent(Envelope), ...authErrors, ...notFoundError },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { db } = c.var.deps;
      await assertService(db, id);
      await db.update(services).set({ status: "draft" }).where(eq(services.id, id));
      return c.json({ service: await serviceResponse(db, id) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/services/{id}/save-as-template",
      tags,
      summary: "Save this service's order and positions as a new template",
      security,
      request: { params: IdParam, ...jsonBody(SaveAsTemplateInput) },
      responses: { 201: jsonContent(z.object({ template: ServiceTemplate }), "Created"), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { name } = c.req.valid("json");
      const { db } = c.var.deps;
      const s = await loadService(db, id);
      // Consecutive slots with the same team and position become one position with a quantity.
      const positions: { teamId: number | null; name: string; quantity: number }[] = [];
      for (const a of s.assignments) {
        const last = positions.at(-1);
        if (last && last.teamId === a.teamId && last.name === a.positionName) last.quantity++;
        else positions.push({ teamId: a.teamId, name: a.positionName, quantity: 1 });
      }
      const template = await createTemplate(db, {
        name,
        defaultTime: s.time,
        description: null,
        items: s.items.map((i) => ({
          kind: i.kind,
          // Songs change week to week; keep the slot, not the song.
          title: i.kind === "song" ? "Song" : i.title,
          durationMinutes: i.durationMinutes,
          teamId: i.teamId,
          defaultMemberId: i.responsibleMemberId,
          responsibleText: i.responsibleText,
          notes: i.kind === "song" ? null : i.notes,
        })),
        positions,
      });
      return c.json({ template }, 201);
    },
  )
  // ------------------------------------------------------------ items
  .openapi(
    createRoute({
      method: "post",
      path: "/services/{id}/items",
      tags,
      summary: "Add to the order of service",
      security,
      request: { params: IdParam, ...jsonBody(ServiceItemInput) },
      responses: { 201: jsonContent(Envelope, "Created"), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { db } = c.var.deps;
      const input = c.req.valid("json");
      if (input.songId && !input.songKey) {
        const [song] = await db.select({ key: songs.defaultKey }).from(songs).where(eq(songs.id, input.songId));
        input.songKey = song?.key ?? null;
      }
      await addItem(db, id, input);
      return c.json({ service: await serviceResponse(db, id) }, 201);
    },
  )
  .openapi(
    createRoute({
      method: "patch",
      path: "/services/{id}/items/{itemId}",
      tags,
      summary: "Change an item in the order of service",
      security,
      request: { params: ItemParam, ...jsonBody(ServiceItemPatch) },
      responses: { 200: jsonContent(Envelope), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { id, itemId } = c.req.valid("param");
      const { db } = c.var.deps;
      await updateItem(db, id, itemId, c.req.valid("json"));
      return c.json({ service: await serviceResponse(db, id) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "delete",
      path: "/services/{id}/items/{itemId}",
      tags,
      summary: "Remove an item from the order of service",
      security,
      request: { params: ItemParam },
      responses: { 200: jsonContent(Envelope), ...authErrors, ...notFoundError },
    }),
    async (c) => {
      const { id, itemId } = c.req.valid("param");
      const { db } = c.var.deps;
      const deleted = await db
        .delete(serviceItems)
        .where(and(eq(serviceItems.id, itemId), eq(serviceItems.serviceId, id)))
        .returning({ id: serviceItems.id });
      if (deleted.length === 0) throw notFound("Item");
      return c.json({ service: await serviceResponse(db, id) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "put",
      path: "/services/{id}/items/order",
      tags,
      summary: "Reorder the order of service",
      description: "Send every item's id in the new order.",
      security,
      request: { params: IdParam, ...jsonBody(ReorderInput) },
      responses: { 200: jsonContent(Envelope), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { ids } = c.req.valid("json");
      const { db } = c.var.deps;
      await assertService(db, id);
      const current = await db.select({ id: serviceItems.id }).from(serviceItems).where(eq(serviceItems.serviceId, id));
      const known = new Set(current.map((r) => r.id));
      if (ids.length !== known.size || new Set(ids).size !== ids.length || !ids.every((x) => known.has(x))) {
        throw new ApiError(422, "The list of items is out of date. Please refresh and try again.");
      }
      await db.transaction(async (tx) => {
        for (const [position, itemId] of ids.entries()) await tx.update(serviceItems).set({ position }).where(eq(serviceItems.id, itemId));
      });
      return c.json({ service: await serviceResponse(db, id) }, 200);
    },
  )
  // ------------------------------------------------------- assignments
  .openapi(
    createRoute({
      method: "post",
      path: "/services/{id}/assignments",
      tags,
      summary: "Add a volunteer slot",
      description: "Leave `memberId` empty for an open slot. On a published service, the person is emailed right away.",
      security,
      request: { params: IdParam, ...jsonBody(AssignmentInput) },
      responses: { 201: jsonContent(Envelope, "Created"), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      await addAssignment(c.var.deps, id, c.req.valid("json"));
      return c.json({ service: await serviceResponse(c.var.deps.db, id) }, 201);
    },
  )
  .openapi(
    createRoute({
      method: "patch",
      path: "/assignments/{id}",
      tags,
      summary: "Change a volunteer slot",
      description:
        "Putting someone new in the slot resets it to waiting and, on a published service, emails them. Staff may also record an answer given in person with `status`.",
      security,
      request: { params: IdParam, ...jsonBody(AssignmentPatch) },
      responses: { 200: jsonContent(Envelope.extend({ assignment: Assignment })), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { deps } = c.var;
      const [assignment] = await deps.db.select().from(serviceAssignments).where(eq(serviceAssignments.id, id));
      if (!assignment) throw notFound("Assignment");
      await updateAssignment(deps, assignment, c.req.valid("json"));
      const service = await serviceResponse(deps.db, assignment.serviceId);
      return c.json({ service, assignment: service.assignments.find((a) => a.id === id)! }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/assignments/{id}/resend",
      tags,
      summary: "Email the request to confirm again",
      security,
      request: { params: IdParam },
      responses: { 200: jsonContent(z.object({ sent: z.boolean() })), ...authErrors, ...notFoundError },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const [assignment] = await c.var.deps.db.select().from(serviceAssignments).where(eq(serviceAssignments.id, id));
      if (!assignment) throw notFound("Assignment");
      return c.json({ sent: await sendAssignmentRequest(c.var.deps, id) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "delete",
      path: "/assignments/{id}",
      tags,
      summary: "Remove a volunteer slot",
      security,
      request: { params: IdParam },
      responses: { ...noContent, ...authErrors, ...notFoundError },
    }),
    async (c) => {
      const deleted = await c.var.deps.db
        .delete(serviceAssignments)
        .where(eq(serviceAssignments.id, c.req.valid("param").id))
        .returning({ id: serviceAssignments.id });
      if (deleted.length === 0) throw notFound("Assignment");
      return c.body(null, 204);
    },
  );
