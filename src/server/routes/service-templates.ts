import { createRoute } from "@hono/zod-openapi";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { IdParam, ServiceTemplate, ServiceTemplateInput } from "@shared/schemas";
import type { Db } from "../db/client";
import { members, serviceTemplateItems, serviceTemplatePositions, serviceTemplates, teams } from "../db/schema";
import { ApiError, notFound } from "../lib/errors";
import { authErrors, jsonBody, jsonContent, noContent, notFoundError, security, validationError } from "../lib/openapi";
import { createRouter } from "../lib/router";
import { personRef } from "../lib/serializers";

const tags = ["Service templates"];
const Envelope = z.object({ template: ServiceTemplate });

const withAll = {
  items: { with: { team: true, defaultMember: true } as const, orderBy: [asc(serviceTemplateItems.position)] },
  positions: { with: { team: true } as const, orderBy: [asc(serviceTemplatePositions.sortOrder), asc(serviceTemplatePositions.id)] },
};

type Row = NonNullable<Awaited<ReturnType<typeof findTemplate>>>;
const findTemplate = (db: Db, id: number) => db.query.serviceTemplates.findFirst({ where: eq(serviceTemplates.id, id), with: withAll });

const serialize = (t: Row): ServiceTemplate => ({
  id: t.id,
  name: t.name,
  defaultTime: t.defaultTime,
  description: t.description,
  items: t.items.map((i) => ({
    id: i.id,
    kind: i.kind,
    title: i.title,
    durationMinutes: i.durationMinutes,
    team: i.team ? { id: i.team.id, name: i.team.name } : null,
    defaultMember: i.defaultMember ? personRef(i.defaultMember) : null,
    responsibleText: i.responsibleText,
    notes: i.notes,
  })),
  positions: t.positions.map((p) => ({ id: p.id, team: p.team ? { id: p.team.id, name: p.team.name } : null, name: p.name, quantity: p.quantity })),
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
});

async function load(db: Db, id: number) {
  const t = await findTemplate(db, id);
  if (!t) throw notFound("Template");
  return serialize(t);
}

/** 422 with a readable message when a team or person referenced by the template doesn't exist. */
async function assertRefs(db: Db, input: z.output<typeof ServiceTemplateInput>) {
  const teamIds = [...new Set([...(input.items ?? []), ...(input.positions ?? [])].map((x) => x.teamId).filter((id): id is number => !!id))];
  const memberIds = [...new Set((input.items ?? []).map((x) => x.defaultMemberId).filter((id): id is number => !!id))];
  if (teamIds.length) {
    const found = await db.select({ id: teams.id }).from(teams).where(inArray(teams.id, teamIds));
    if (found.length !== teamIds.length) throw new ApiError(422, "One of those teams no longer exists.");
  }
  if (memberIds.length) {
    const found = await db.select({ id: members.id }).from(members).where(inArray(members.id, memberIds));
    if (found.length !== memberIds.length) throw new ApiError(422, "One of those people no longer exists.");
  }
}

async function save(db: Db, id: number | null, input: z.output<typeof ServiceTemplateInput>) {
  await assertRefs(db, input);
  return db.transaction(async (tx) => {
    const { items, positions, ...fields } = input;
    let templateId = id;
    if (templateId === null) {
      const [row] = await tx.insert(serviceTemplates).values(fields).returning({ id: serviceTemplates.id });
      templateId = row!.id;
    } else if (Object.keys(fields).length) {
      const updated = await tx.update(serviceTemplates).set(fields).where(eq(serviceTemplates.id, templateId)).returning({ id: serviceTemplates.id });
      if (updated.length === 0) throw notFound("Template");
    } else if (!(await tx.query.serviceTemplates.findFirst({ where: eq(serviceTemplates.id, templateId) }))) {
      throw notFound("Template");
    }
    if (items) {
      await tx.delete(serviceTemplateItems).where(eq(serviceTemplateItems.templateId, templateId));
      if (items.length) await tx.insert(serviceTemplateItems).values(items.map((it, i) => ({ ...it, templateId: templateId!, position: i })));
    }
    if (positions) {
      await tx.delete(serviceTemplatePositions).where(eq(serviceTemplatePositions.templateId, templateId));
      if (positions.length) await tx.insert(serviceTemplatePositions).values(positions.map((p, i) => ({ ...p, templateId: templateId!, sortOrder: i })));
    }
    return templateId;
  });
}

export async function createTemplate(db: Db, input: z.output<typeof ServiceTemplateInput>) {
  return load(db, await save(db, null, input));
}

export const serviceTemplateRoutes = createRouter()
  .openapi(
    createRoute({
      method: "get",
      path: "/service-templates",
      tags,
      summary: "List service templates",
      security,
      responses: { 200: jsonContent(z.object({ templates: z.array(ServiceTemplate) })), ...authErrors },
    }),
    async (c) => {
      const rows = await c.var.deps.db.query.serviceTemplates.findMany({ with: withAll, orderBy: asc(serviceTemplates.name) });
      return c.json({ templates: rows.map(serialize) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "post",
      path: "/service-templates",
      tags,
      summary: "Create a service template",
      security,
      request: jsonBody(ServiceTemplateInput),
      responses: { 201: jsonContent(Envelope, "Created"), ...authErrors, ...validationError },
    }),
    async (c) => c.json({ template: await createTemplate(c.var.deps.db, c.req.valid("json")) }, 201),
  )
  .openapi(
    createRoute({
      method: "get",
      path: "/service-templates/{id}",
      tags,
      summary: "Get a service template",
      security,
      request: { params: IdParam },
      responses: { 200: jsonContent(Envelope), ...authErrors, ...notFoundError },
    }),
    async (c) => c.json({ template: await load(c.var.deps.db, c.req.valid("param").id) }, 200),
  )
  .openapi(
    createRoute({
      method: "patch",
      path: "/service-templates/{id}",
      tags,
      summary: "Update a service template",
      description: "Sending `items` or `positions` replaces that whole list. Services already created from the template don't change.",
      security,
      request: { params: IdParam, ...jsonBody(ServiceTemplateInput.partial()) },
      responses: { 200: jsonContent(Envelope), ...authErrors, ...notFoundError, ...validationError },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { db } = c.var.deps;
      await save(db, id, c.req.valid("json") as z.output<typeof ServiceTemplateInput>);
      return c.json({ template: await load(db, id) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: "delete",
      path: "/service-templates/{id}",
      tags,
      summary: "Delete a service template",
      description: "Services made from it are kept.",
      security,
      request: { params: IdParam },
      responses: { ...noContent, ...authErrors, ...notFoundError },
    }),
    async (c) => {
      const deleted = await c.var.deps.db
        .delete(serviceTemplates)
        .where(eq(serviceTemplates.id, c.req.valid("param").id))
        .returning({ id: serviceTemplates.id });
      if (deleted.length === 0) throw notFound("Template");
      return c.body(null, 204);
    },
  );
