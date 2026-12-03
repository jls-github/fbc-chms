/**
 * Serving: volunteers' side of service planning. Signed-in members (in the
 * member app) see and answer their assignments, block out dates and read the
 * order of service; team leaders also fill their team's slots and pick songs
 * for the parts of the service their team owns. Email links let anyone answer
 * without signing in.
 */
import { createRoute } from "@hono/zod-openapi";
import { and, asc, eq, gte, ilike, or } from "drizzle-orm";
import type { Context } from "hono";
import { z } from "zod";
import {
  AssignmentInput,
  AssignmentPatch,
  Blockout,
  BlockoutInput,
  ErrorResponse,
  IdParam,
  LeaderItemPatch,
  LeaderSchedule,
  MyServing,
  PublicAssignment,
  RespondInput,
  ServingService,
  Song,
} from "@shared/schemas";
import { blockouts, serviceAssignments, serviceItems, songs, teams } from "../db/schema";
import { clientIp } from "../lib/client-ip";
import { ApiError, notFound } from "../lib/errors";
import { authErrors, jsonBody, jsonContent, noContent, notFoundError, security, validationError } from "../lib/openapi";
import { rateLimiter } from "../lib/rate-limit";
import { createRouter, type AppEnv } from "../lib/router";
import { personRef } from "../lib/serializers";
import { addDays, findByToken, loadSchedule, loadService, recordResponse, serializeItem, serializeSong, today } from "../lib/services";
import { appTags, requireMember } from "./member-app";
import { addAssignment, updateAssignment, updateItem } from "./services";

const MINUTE = 60 * 1000;
export const servingLimits = {
  lookups: rateLimiter({ limit: 60, windowMs: 10 * MINUTE }),
  answers: rateLimiter({ limit: 20, windowMs: 10 * MINUTE }),
  reset() {
    this.lookups.reset();
    this.answers.reset();
  },
};

const tags = [...appTags, "Serving"];
const tooMany = { 429: jsonContent(ErrorResponse, "Too many requests") } as const;
const TokenParam = z.object({ token: z.string().min(20).max(100) });
const TeamServiceParam = z.object({ id: z.coerce.number().int().positive(), serviceId: z.coerce.number().int().positive() });
const ItemParam = z.object({ id: z.coerce.number().int().positive(), itemId: z.coerce.number().int().positive() });

const isStaff = (c: Context<AppEnv>) => c.var.user.role === "admin" || c.var.user.role === "staff";

async function ledTeamIds(c: Context<AppEnv>, memberId: number) {
  const rows = await c.var.deps.db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.leaderId, memberId)).orderBy(asc(teams.name));
  return rows;
}

/** The team's leader (or staff) only. */
async function requireLeader(c: Context<AppEnv>, teamId: number | null) {
  const me = await requireMember(c);
  if (!teamId) {
    if (isStaff(c)) return me;
    throw new ApiError(403, "Only the church office can change that.");
  }
  const [team] = await c.var.deps.db.select().from(teams).where(eq(teams.id, teamId));
  if (!team) throw notFound("Team");
  if (team.leaderId !== me.id && !isStaff(c)) throw new ApiError(403, `Only the leader of ${team.name} can change that.`);
  return me;
}

async function myAssignment(c: Context<AppEnv>, id: number) {
  const me = await requireMember(c);
  const a = await c.var.deps.db.query.serviceAssignments.findFirst({ where: eq(serviceAssignments.id, id), with: { service: true } });
  if (!a || a.memberId !== me.id || a.service.status !== "published") throw notFound("Assignment");
  return a;
}

const serializeBlockout = (b: typeof blockouts.$inferSelect): Blockout => ({ id: b.id, startDate: b.startDate, endDate: b.endDate, note: b.note });

export const servingRoutes = createRouter()
  .openapi(
    createRoute({
      method: "get",
      path: "/app/serving",
      tags,
      summary: "My upcoming serving, blockout dates and the teams I lead",
      security,
      responses: { 200: jsonContent(MyServing), ...authErrors },
    }),
    async (c) => {
      const me = await requireMember(c);
      const { db } = c.var.deps;
      const rows = await db.query.serviceAssignments.findMany({
        where: eq(serviceAssignments.memberId, me.id),
        with: { service: true, team: true },
      });
      const assignments = rows
        .filter((a) => a.service.status === "published" && a.service.date >= today())
        .sort((a, b) => a.service.date.localeCompare(b.service.date) || (a.service.time ?? "").localeCompare(b.service.time ?? "") || a.id - b.id)
        .map((a) => ({
          id: a.id,
          positionName: a.positionName,
          team: a.team ? { id: a.team.id, name: a.team.name } : null,
          status: a.status,
          declineNote: a.declineNote,
          service: { id: a.service.id, date: a.service.date, time: a.service.time, title: a.service.title, sermonTitle: a.service.sermonTitle },
        }));
      const away = await db
        .select()
        .from(blockouts)
        .where(and(eq(blockouts.memberId, me.id), gte(blockouts.endDate, today())))
        .orderBy(asc(blockouts.startDate));
      return c.json({ assignments, blockouts: away.map(serializeBlockout), leads: await ledTeamIds(c, me.id) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/app/serving/assignments/{id}/respond",
      tags,
      summary: "Accept or decline a serving request",
      description: "You can change your answer until the service. Declining lets the team leader know.",
      security,
      request: { params: IdParam, ...jsonBody(RespondInput) },
      responses: { 200: jsonContent(z.object({ status: z.enum(["pending", "accepted", "declined"]) })), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const a = await myAssignment(c, c.req.valid("param").id);
      if (a.service.date < today()) throw new ApiError(422, "That service has already happened.");
      const { response, note } = c.req.valid("json");
      const updated = await recordResponse(c.var.deps, a, response, note);
      return c.json({ status: updated.status }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/app/serving/blockouts",
      tags,
      summary: "Add dates I can't serve",
      security,
      request: jsonBody(BlockoutInput),
      responses: { 201: jsonContent(z.object({ blockout: Blockout }), "Created"), ...authErrors, ...validationError },
    }),
    async (c) => {
      const me = await requireMember(c);
      const [row] = await c.var.deps.db.insert(blockouts).values({ ...c.req.valid("json"), memberId: me.id }).returning();
      return c.json({ blockout: serializeBlockout(row!) }, 201);
    },
  )
  .openapi(
    createRoute({
      method: "delete",
      path: "/app/serving/blockouts/{id}",
      tags,
      summary: "Remove blockout dates",
      security,
      request: { params: IdParam },
      responses: { ...noContent, ...authErrors, ...notFoundError },
    }),
    async (c) => {
      const me = await requireMember(c);
      const deleted = await c.var.deps.db
        .delete(blockouts)
        .where(and(eq(blockouts.id, c.req.valid("param").id), eq(blockouts.memberId, me.id)))
        .returning({ id: blockouts.id });
      if (deleted.length === 0) throw notFound("Blockout");
      return c.body(null, 204);
    },
  )
  .openapi(
    createRoute({
      method: "get",
      path: "/app/serving/services/{id}",
      tags,
      summary: "The order of service for a service I'm serving at",
      description: "Open to everyone scheduled on a published service, and to leaders of teams with a part in it (drafts included).",
      security,
      request: { params: IdParam },
      responses: { 200: jsonContent(z.object({ service: ServingService })), ...authErrors, ...notFoundError },
    }),
    async (c) => {
      const me = await requireMember(c);
      const { db } = c.var.deps;
      const s = await loadService(db, c.req.valid("param").id).catch(() => null);
      if (!s) throw notFound("Service");
      const led = new Set((await ledTeamIds(c, me.id)).map((t) => t.id));
      const leadsHere = s.items.some((i) => i.teamId && led.has(i.teamId)) || s.assignments.some((a) => a.teamId && led.has(a.teamId));
      const servingHere = s.status === "published" && s.assignments.some((a) => a.memberId === me.id);
      if (!servingHere && !leadsHere && !isStaff(c)) throw notFound("Service");
      return c.json(
        {
          service: {
            id: s.id,
            date: s.date,
            time: s.time,
            title: s.title,
            status: s.status,
            sermonTitle: s.sermonTitle,
            scripture: s.scripture,
            seriesName: s.seriesName,
            items: s.items.map((i) => ({ ...serializeItem(i), canEdit: isStaff(c) || (!!i.teamId && led.has(i.teamId)) })),
            team: s.assignments
              .filter((a) => a.memberId)
              .map((a) => ({
                id: a.id,
                positionName: a.positionName,
                team: a.team ? { id: a.team.id, name: a.team.name } : null,
                name: a.member ? `${a.member.firstName} ${a.member.lastName}` : null,
                status: a.status,
              })),
          },
        },
        200,
      );
    },
  )
  .openapi(
    createRoute({
      method: "patch",
      path: "/app/serving/services/{id}/items/{itemId}",
      tags,
      summary: "Team leaders: pick the song (and key) for a part of the service your team owns",
      security,
      request: { params: ItemParam, ...jsonBody(LeaderItemPatch) },
      responses: { 200: jsonContent(z.object({ ok: z.literal(true) })), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { id, itemId } = c.req.valid("param");
      const [item] = await c.var.deps.db
        .select()
        .from(serviceItems)
        .where(and(eq(serviceItems.id, itemId), eq(serviceItems.serviceId, id)));
      if (!item) throw notFound("Item");
      await requireLeader(c, item.teamId);
      await updateItem(c.var.deps.db, id, itemId, c.req.valid("json"));
      return c.json({ ok: true as const }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "get",
      path: "/app/serving/songs",
      tags,
      summary: "Search the song library",
      security,
      request: { query: z.object({ q: z.string().trim().max(100).optional() }) },
      responses: { 200: jsonContent(z.object({ songs: z.array(Song) })), ...authErrors },
    }),
    async (c) => {
      await requireMember(c);
      const { q } = c.req.valid("query");
      const like = q ? `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
      const rows = await c.var.deps.db
        .select()
        .from(songs)
        .where(and(eq(songs.archived, false), like ? or(ilike(songs.title, like), ilike(songs.author, like)) : undefined))
        .orderBy(asc(songs.title))
        .limit(50);
      return c.json({ songs: rows.map((s) => serializeSong(s)) }, 200);
    },
  )
  // --------------------------------------------------------- team leaders
  .openapi(
    createRoute({
      method: "get",
      path: "/app/serving/teams/{id}",
      tags,
      summary: "Team leaders: your team's schedule for the next 8 weeks",
      security,
      request: { params: IdParam },
      responses: { 200: jsonContent(LeaderSchedule), ...authErrors, ...notFoundError },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      await requireLeader(c, id);
      const { db } = c.var.deps;
      const team = await db.query.teams.findFirst({ where: eq(teams.id, id), with: { leader: true, memberships: { with: { member: true } } } });
      const from = today();
      const schedule = await loadSchedule(db, { from, to: addDays(from, 56), teamId: id });
      const roster = [...team!.memberships.map((m) => m.member), ...(team!.leader ? [team!.leader] : [])]
        .filter((m, i, all) => all.findIndex((x) => x.id === m.id) === i && m.status !== "archived")
        .map(personRef)
        .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
      return c.json(
        {
          team: { id: team!.id, name: team!.name },
          roster,
          services: schedule.map(({ service: s, assignments }) => ({ id: s.id, date: s.date, time: s.time, title: s.title, status: s.status, assignments })),
        },
        200,
      );
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/app/serving/teams/{id}/services/{serviceId}/assignments",
      tags,
      summary: "Team leaders: add a slot for your team",
      security,
      request: { params: TeamServiceParam, ...jsonBody(AssignmentInput.omit({ teamId: true })) },
      responses: { 201: jsonContent(z.object({ ok: z.literal(true) }), "Created"), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { id, serviceId } = c.req.valid("param");
      await requireLeader(c, id);
      await addAssignment(c.var.deps, serviceId, { ...c.req.valid("json"), teamId: id });
      return c.json({ ok: true as const }, 201);
    },
  )
  .openapi(
    createRoute({
      method: "patch",
      path: "/app/serving/team-assignments/{id}",
      tags,
      summary: "Team leaders: change who's in one of your team's slots",
      security,
      request: { params: IdParam, ...jsonBody(AssignmentPatch.omit({ teamId: true })) },
      responses: { 200: jsonContent(z.object({ ok: z.literal(true) })), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const [a] = await c.var.deps.db.select().from(serviceAssignments).where(eq(serviceAssignments.id, c.req.valid("param").id));
      if (!a) throw notFound("Assignment");
      await requireLeader(c, a.teamId);
      await updateAssignment(c.var.deps, a, c.req.valid("json"));
      return c.json({ ok: true as const }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "delete",
      path: "/app/serving/team-assignments/{id}",
      tags,
      summary: "Team leaders: remove one of your team's slots",
      security,
      request: { params: IdParam },
      responses: { ...noContent, ...authErrors, ...notFoundError },
    }),
    async (c) => {
      const { db } = c.var.deps;
      const [a] = await db.select().from(serviceAssignments).where(eq(serviceAssignments.id, c.req.valid("param").id));
      if (!a) throw notFound("Assignment");
      await requireLeader(c, a.teamId);
      await db.delete(serviceAssignments).where(eq(serviceAssignments.id, a.id));
      return c.body(null, 204);
    },
  );

// ---------------------------------------------------------- public (no auth)

const publicTags = ["Serving (public)"];

function toPublic(a: NonNullable<Awaited<ReturnType<typeof findByToken>>>) {
  return {
    firstName: a.member!.firstName,
    positionName: a.positionName,
    teamName: a.team?.name ?? null,
    status: a.status,
    declineNote: a.declineNote,
    service: { date: a.service.date, time: a.service.time, title: a.service.title },
  };
}

const goneLink = "This link has expired. Open the FBC app, or contact the church office.";

export const publicServingRoutes = createRouter()
  .openapi(
    createRoute({
      method: "get",
      path: "/public/serving/{token}",
      tags: publicTags,
      summary: "Look up a serving request from an email link",
      description: "No authentication. Looking never changes anything (email scanners open links), so answering is a separate POST.",
      request: { params: TokenParam },
      responses: { 200: jsonContent(z.object({ assignment: PublicAssignment })), 404: jsonContent(ErrorResponse, "Unknown or expired link"), ...tooMany },
    }),
    async (c) => {
      if (servingLimits.lookups.hit(clientIp(c))) throw new ApiError(429, "Too many requests. Please wait a few minutes.");
      const a = await findByToken(c.var.deps.db, c.req.valid("param").token);
      if (!a) throw new ApiError(404, goneLink);
      return c.json({ assignment: toPublic(a) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/public/serving/{token}",
      tags: publicTags,
      summary: "Accept or decline a serving request from an email link",
      request: { params: TokenParam, ...jsonBody(RespondInput) },
      responses: {
        200: jsonContent(z.object({ assignment: PublicAssignment })),
        404: jsonContent(ErrorResponse, "Unknown or expired link"),
        ...tooMany,
        ...validationError,
      },
    }),
    async (c) => {
      if (servingLimits.answers.hit(clientIp(c))) throw new ApiError(429, "Too many requests. Please wait a few minutes.");
      const { db } = c.var.deps;
      const a = await findByToken(db, c.req.valid("param").token);
      if (!a) throw new ApiError(404, goneLink);
      const { response, note } = c.req.valid("json");
      await recordResponse(c.var.deps, a, response, note);
      const fresh = await findByToken(db, c.req.valid("param").token);
      return c.json({ assignment: toPublic(fresh!) }, 200);
    },
  );
