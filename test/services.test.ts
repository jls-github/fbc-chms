import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { serviceAssignments } from "../src/server/db/schema";
import { addDays, runServingReminders, today } from "../src/server/lib/services";
import { createTestContext } from "./helpers";

const ctx = await createTestContext();
let staff: Awaited<ReturnType<typeof ctx.signIn>>;
beforeEach(async () => {
  await ctx.reset();
  staff = await ctx.signIn("office@test.org", "admin");
});
afterAll(() => ctx.close());

/** The Sunday at least a week out, so it's always in the future. */
const sunday = (weeksOut = 1) => {
  let d = addDays(today(), 7 * weeksOut);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 0) d = addDays(d, 1);
  return d;
};

const bearer = (token: string) => {
  const c = ctx.client();
  const h = { authorization: `Bearer ${token}` };
  return {
    get: (p: string) => c.get(p, h),
    post: (p: string, b?: unknown) => c.post(p, b ?? {}, h),
    patch: (p: string, b: unknown) => c.patch(p, b, h),
    delete: (p: string) => c.delete(p, h),
  };
};

const person = (firstName: string, lastName: string, extra: Record<string, unknown> = {}) =>
  staff
    .post("/members", { firstName, lastName, status: "active", email: `${firstName.toLowerCase()}@example.org`, ...extra })
    .then((r) => r.json.member);

/** A member with an approved member-app account. */
async function appMember(firstName: string, lastName: string, phone: string) {
  const m = await person(firstName, lastName, { phone });
  const s = await ctx.client().post("/public/app/signup", {
    firstName,
    lastName,
    email: `${firstName.toLowerCase()}@example.org`,
    phone,
    password: "serving gladly",
  });
  await staff.post(`/app-accounts/${s.json.user.id}/approve`, { memberId: m.id });
  return { member: m, app: bearer(s.json.token) };
}

const linkToken = (text: string) => text.match(/\/s\/([\w-]+)\?r=accept/)![1]!;

async function sundayTemplate() {
  const nursery = (await staff.post("/teams", { name: "Nursery" })).json.team;
  const worship = (await staff.post("/teams", { name: "Worship" })).json.team;
  const res = await staff.post("/service-templates", {
    name: "Sunday Morning",
    defaultTime: "10:30",
    items: [
      { kind: "header", title: "Gathering" },
      { kind: "item", title: "Welcome", durationMinutes: 3, responsibleText: "Pastor" },
      { kind: "song", title: "Song", durationMinutes: 5, teamId: worship.id },
      { kind: "item", title: "Sermon", durationMinutes: 35 },
    ],
    positions: [
      { teamId: worship.id, name: "Vocals", quantity: 2 },
      { teamId: nursery.id, name: "Nursery (0–2)", quantity: 2 },
      { name: "Greeter" },
    ],
  });
  expect(res.status).toBe(201);
  return { template: res.json.template, nursery, worship };
}

describe("songs", () => {
  it("creates, searches and imports without duplicating", async () => {
    const created = await staff.post("/songs", { title: "Be Thou My Vision", author: "Traditional", ccliNumber: "30639", defaultKey: "D" });
    expect(created.status).toBe(201);
    expect(created.json.song).toMatchObject({ title: "Be Thou My Vision", timesUsed: 0, lastUsed: null });
    expect((await staff.post("/songs", { title: "" })).status).toBe(422);
    expect((await staff.post("/songs", { title: "X", chartUrl: "not a url" })).status).toBe(422);

    const rows = [
      { title: "be thou my vision", defaultKey: "Eb" }, // matches by title, case-insensitive
      { title: "In Christ Alone", ccliNumber: "3350395", author: "Getty/Townend" },
      { title: "In Christ Alone (alt)", ccliNumber: "3,350,395" }, // matches the row above by CCLI
      { title: "Doxology" },
    ];
    const preview = await staff.post("/songs/import", { rows });
    expect(preview.json).toMatchObject({ created: 2, updated: 2 });
    expect((await staff.get("/songs")).json.songs).toHaveLength(1); // dry run saved nothing

    const real = await staff.post("/songs/import", { rows, dryRun: false });
    expect(real.json).toMatchObject({ created: 2, updated: 2 });
    const again = await staff.post("/songs/import", { rows, dryRun: false });
    expect(again.json).toMatchObject({ created: 0, updated: 4 });

    const all = (await staff.get("/songs")).json.songs;
    expect(all.map((s: { title: string }) => s.title)).toEqual(["Be Thou My Vision", "Doxology", "In Christ Alone"]);
    expect(all.find((s: { title: string }) => s.title === "Be Thou My Vision")).toMatchObject({ defaultKey: "Eb", author: "Traditional" });
    expect((await staff.get("/songs?q=getty")).json.songs).toHaveLength(1);
  });
});

describe("templates and services", () => {
  it("copies a template into a service; later edits don't touch the template", async () => {
    const { template, worship } = await sundayTemplate();
    expect(template.items.map((i: { title: string }) => i.title)).toEqual(["Gathering", "Welcome", "Song", "Sermon"]);

    const date = sunday();
    const res = await staff.post("/services", { date, templateId: template.id, sermonTitle: "The Good Shepherd" });
    expect(res.status).toBe(201);
    const service = res.json.service;
    expect(service).toMatchObject({ date, time: "10:30", title: "Sunday Morning", status: "draft", staffing: { slots: 5, filled: 0 } });
    expect(service.items).toHaveLength(4);
    expect(service.assignments.map((a: { positionName: string }) => a.positionName)).toEqual([
      "Vocals",
      "Vocals",
      "Nursery (0–2)",
      "Nursery (0–2)",
      "Greeter",
    ]);

    // Pick a song; title and key come from the library.
    const song = (await staff.post("/songs", { title: "Psalm 23", defaultKey: "G" })).json.song;
    const songItem = service.items.find((i: { kind: string }) => i.kind === "song");
    const withSong = await staff.patch(`/services/${service.id}/items/${songItem.id}`, { songId: song.id });
    expect(withSong.json.service.items[2]).toMatchObject({ title: "Psalm 23", songKey: "G", song: { id: song.id }, team: { id: worship.id } });

    // Reorder, add and remove.
    const ids = service.items.map((i: { id: number }) => i.id);
    const order = await ctx.app.request(`/api/v1/services/${service.id}/items/order`, {
      method: "PUT",
      headers: { cookie: staff.cookie, "content-type": "application/json" },
      body: JSON.stringify({ ids: [ids[0], ids[2], ids[1], ids[3]] }),
    });
    expect(order.status).toBe(200);
    expect((await order.json()).service.items.map((i: { title: string }) => i.title)).toEqual(["Gathering", "Psalm 23", "Welcome", "Sermon"]);
    const stale = await ctx.app.request(`/api/v1/services/${service.id}/items/order`, {
      method: "PUT",
      headers: { cookie: staff.cookie, "content-type": "application/json" },
      body: JSON.stringify({ ids: [ids[0]] }),
    });
    expect(stale.status).toBe(422);

    await staff.post(`/services/${service.id}/items`, { title: "Offering", durationMinutes: 4 });
    const removed = await staff.delete(`/services/${service.id}/items/${ids[3]}`);
    expect(removed.json.service.items.map((i: { title: string }) => i.title)).toEqual(["Gathering", "Psalm 23", "Welcome", "Offering"]);

    // The template is untouched.
    const t = (await staff.get(`/service-templates/${template.id}`)).json.template;
    expect(t.items.map((i: { title: string }) => i.title)).toEqual(["Gathering", "Welcome", "Song", "Sermon"]);

    // Song history counts scheduled services as "next", not "last".
    const s = (await staff.get(`/songs/${song.id}`)).json;
    expect(s.song).toMatchObject({ nextUse: date, lastUsed: null });
    expect(s.uses).toEqual([{ serviceId: service.id, date, title: "Sunday Morning", key: "G" }]);

    // Save as a new template: songs become generic slots, positions collapse back to quantities.
    const saved = await staff.post(`/services/${service.id}/save-as-template`, { name: "Communion Sunday" });
    expect(saved.status).toBe(201);
    expect(saved.json.template.items[1]).toMatchObject({ kind: "song", title: "Song" });
    expect(saved.json.template.positions.map((p: { name: string; quantity: number }) => [p.name, p.quantity])).toEqual([
      ["Vocals", 2],
      ["Nursery (0–2)", 2],
      ["Greeter", 1],
    ]);
  });

  it("creates a run of Sundays, skipping ones that exist", async () => {
    const { template } = await sundayTemplate();
    const first = sunday();
    await staff.post("/services", { date: addDays(first, 7), templateId: template.id });
    const batch = await staff.post("/services/batch", { templateId: template.id, from: first, through: addDays(first, 21) });
    expect(batch.status).toBe(201);
    expect(batch.json.services.map((s: { date: string }) => s.date)).toEqual([first, addDays(first, 14), addDays(first, 21)]);
    expect((await staff.get(`/services?from=${first}`)).json.services).toHaveLength(4);
    expect((await staff.post("/services/batch", { templateId: template.id, from: first, through: addDays(first, 400) })).status).toBe(422);
  });
});

describe("volunteer scheduling", () => {
  it("asks volunteers on publish and takes answers from email links", async () => {
    const { template, nursery } = await sundayTemplate();
    const ruth = await person("Ruth", "Moab");
    const naomi = await person("Naomi", "Bethlehem");
    await staff.patch(`/teams/${nursery.id}`, { leaderId: naomi.id });
    const date = sunday();
    const service = (await staff.post("/services", { date, templateId: template.id })).json.service;
    const slot = service.assignments.find((a: { positionName: string }) => a.positionName.startsWith("Nursery"));

    // Drafts don't email anyone.
    await staff.patch(`/assignments/${slot.id}`, { memberId: ruth.id });
    expect(ctx.mail).toHaveLength(0);

    const published = await staff.post(`/services/${service.id}/publish`);
    expect(published.json).toMatchObject({ notified: 1, service: { status: "published" } });
    expect(ctx.mail[0]).toMatchObject({ to: "ruth@example.org" });
    expect(ctx.mail[0]!.text).toContain("Nursery (0–2) (Nursery)");
    // Publishing again doesn't re-send.
    expect((await staff.post(`/services/${service.id}/publish`)).json.notified).toBe(0);

    const token = linkToken(ctx.mail[0]!.text);
    const pub = ctx.client();
    const look = await pub.get(`/public/serving/${token}`);
    expect(look.json.assignment).toMatchObject({ firstName: "Ruth", status: "pending", service: { date } });
    expect((await pub.get(`/public/serving/${token}`)).json.assignment.status).toBe("pending"); // looking never answers

    expect((await pub.post(`/public/serving/${token}`, { response: "accept" })).json.assignment.status).toBe("accepted");
    // They can change their mind; the leader hears about it.
    ctx.mail.length = 0;
    const declined = await pub.post(`/public/serving/${token}`, { response: "decline", note: "Sick kids" });
    expect(declined.json.assignment).toMatchObject({ status: "declined", declineNote: "Sick kids" });
    expect(ctx.mail).toEqual([expect.objectContaining({ to: "naomi@example.org", subject: expect.stringContaining("Needs a replacement") })]);

    const after = (await staff.get(`/services/${service.id}`)).json.service;
    expect(after.staffing).toMatchObject({ slots: 5, filled: 0, declined: 1 });
    // The declined slot stays visible (in red) until someone replaces them.
    expect(after.assignments.find((a: { id: number }) => a.id === slot.id)).toMatchObject({ status: "declined", member: { id: ruth.id } });

    // Replacing them resets the slot, emails the new person and retires the old link.
    ctx.mail.length = 0;
    const swapped = await staff.patch(`/assignments/${slot.id}`, { memberId: naomi.id });
    expect(swapped.json.assignment).toMatchObject({ status: "pending", declineNote: null, member: { id: naomi.id } });
    expect(ctx.mail[0]!.to).toBe("naomi@example.org");
    expect((await pub.get(`/public/serving/${token}`)).status).toBe(404);
    expect((await pub.get(`/public/serving/not-a-real-token-at-all-xyz`)).status).toBe(404);
  });

  it("flags blockouts and double-booking", async () => {
    const { template } = await sundayTemplate();
    const date = sunday();
    const { member: ruth, app } = await appMember("Ruth", "Moab", "3605550111");
    const block = await app.post("/app/serving/blockouts", { startDate: addDays(date, -2), endDate: addDays(date, 2), note: "Camping" });
    expect(block.status).toBe(201);
    expect((await app.post("/app/serving/blockouts", { startDate: date, endDate: addDays(date, -1) })).status).toBe(422);

    const service = (await staff.post("/services", { date, templateId: template.id })).json.service;
    const [a, b] = service.assignments;
    await staff.patch(`/assignments/${a.id}`, { memberId: ruth.id });
    const res = await staff.patch(`/assignments/${b.id}`, { memberId: ruth.id });
    expect(res.json.assignment.conflicts).toEqual(["Away: Camping", "Also serving another position this service"]);

    const schedule = (await staff.get(`/schedule?from=${date}&to=${date}`)).json.services;
    expect(schedule[0].assignments[0].conflicts).toContain("Away: Camping");

    await app.delete(`/app/serving/blockouts/${block.json.blockout.id}`);
    await staff.delete(`/assignments/${b.id}`);
    expect((await staff.get(`/services/${service.id}`)).json.service.assignments[0].conflicts).toEqual([]);
  });

  it("sends one midweek reminder per person", async () => {
    const { template } = await sundayTemplate();
    const ruth = await person("Ruth", "Moab");
    const boaz = await person("Boaz", "Bethlehem");
    // A Sunday and the Wednesday 10am (Pacific) before it.
    const date = sunday();
    const wednesday = new Date(`${addDays(date, -4)}T18:00:00Z`);
    const deps = { db: ctx.db, mailer: async (m: (typeof ctx.mail)[number]) => void ctx.mail.push(m) };
    const service = (await staff.post("/services", { date, templateId: template.id })).json.service;
    await staff.patch(`/assignments/${service.assignments[0].id}`, { memberId: ruth.id });
    await staff.patch(`/assignments/${service.assignments[1].id}`, { memberId: boaz.id, status: "accepted" });
    await staff.post(`/services/${service.id}/publish`);
    ctx.mail.length = 0;

    expect(await runServingReminders(deps, new Date(`${addDays(date, -6)}T18:00:00Z`))).toBe(0); // Monday: too early
    expect(await runServingReminders(deps, wednesday)).toBe(2);
    expect(ctx.mail.map((m) => [m.to, m.subject.split(":")[0]]).sort()).toEqual([
      ["boaz@example.org", "See you Sunday"],
      ["ruth@example.org", "Reminder"],
    ]);
    expect(await runServingReminders(deps, wednesday)).toBe(0);
    const rows = await ctx.db.select().from(serviceAssignments).where(eq(serviceAssignments.serviceId, service.id));
    expect(rows.filter((r) => r.reminderSentAt)).toHaveLength(2);
  });
});

describe("serving in the member app", () => {
  it("shows my published assignments and lets me answer", async () => {
    const { template, nursery, worship } = await sundayTemplate();
    const { member: ruth, app } = await appMember("Ruth", "Moab", "3605550111");
    const date = sunday();
    const service = (await staff.post("/services", { date, templateId: template.id })).json.service;
    const slot = service.assignments.find((a: { team: { id: number } | null }) => a.team?.id === nursery.id);
    await staff.patch(`/assignments/${slot.id}`, { memberId: ruth.id });

    // Not visible while it's a draft.
    expect((await app.get("/app/serving")).json.assignments).toEqual([]);
    expect((await app.get(`/app/serving/services/${service.id}`)).status).toBe(404);

    await staff.post(`/services/${service.id}/publish`);
    const mine = (await app.get("/app/serving")).json;
    expect(mine.assignments).toEqual([expect.objectContaining({ id: slot.id, status: "pending", team: { id: nursery.id, name: "Nursery" } })]);
    expect(mine.leads).toEqual([]);

    const plan = (await app.get(`/app/serving/services/${service.id}`)).json.service;
    expect(plan.items.map((i: { title: string }) => i.title)).toEqual(["Gathering", "Welcome", "Song", "Sermon"]);
    expect(plan.items.every((i: { canEdit: boolean }) => !i.canEdit)).toBe(true);
    expect(plan.team).toEqual([expect.objectContaining({ name: "Ruth Moab", positionName: "Nursery (0–2)" })]);

    expect((await app.post(`/app/serving/assignments/${slot.id}/respond`, { response: "accept" })).json.status).toBe("accepted");

    // Other people's slots and team-leader tools are off limits.
    const other = service.assignments.find((a: { team: { id: number } | null }) => a.team?.id === worship.id);
    expect((await app.post(`/app/serving/assignments/${other.id}/respond`, { response: "accept" })).status).toBe(404);
    expect((await app.get(`/app/serving/teams/${worship.id}`)).status).toBe(403);
    expect((await app.patch(`/app/serving/team-assignments/${other.id}`, { memberId: ruth.id })).status).toBe(403);
    // Members can't reach the staff API.
    expect((await app.get(`/services/${service.id}`)).status).toBe(403);
  });

  it("lets a team leader fill their team's slots and pick songs", async () => {
    const { template, nursery, worship } = await sundayTemplate();
    const { member: asaph, app: leader } = await appMember("Asaph", "Levi", "3605550122");
    const heman = await person("Heman", "Levi");
    await staff.patch(`/teams/${worship.id}`, { leaderId: asaph.id });
    await staff.post(`/teams/${worship.id}/members`, { memberId: heman.id, role: "Vocals" });
    const song = (await staff.post("/songs", { title: "Psalm 150", defaultKey: "A" })).json.song;
    const date = sunday();
    const service = (await staff.post("/services", { date, templateId: template.id })).json.service;

    expect((await leader.get("/app/serving")).json.leads).toEqual([{ id: worship.id, name: "Worship" }]);
    const sched = (await leader.get(`/app/serving/teams/${worship.id}`)).json;
    expect(sched.roster.map((p: { firstName: string }) => p.firstName)).toEqual(["Asaph", "Heman"]);
    expect(sched.services[0].assignments.map((a: { positionName: string }) => a.positionName)).toEqual(["Vocals", "Vocals"]);

    // Leaders can see their draft and edit only their team's parts.
    const plan = (await leader.get(`/app/serving/services/${service.id}`)).json.service;
    expect(plan.status).toBe("draft");
    const songItem = plan.items.find((i: { kind: string }) => i.kind === "song");
    const welcome = plan.items.find((i: { title: string }) => i.title === "Welcome");
    expect(songItem.canEdit).toBe(true);
    expect(welcome.canEdit).toBe(false);
    expect((await leader.patch(`/app/serving/services/${service.id}/items/${songItem.id}`, { songId: song.id })).status).toBe(200);
    expect((await leader.patch(`/app/serving/services/${service.id}/items/${welcome.id}`, { title: "Hi" })).status).toBe(403);
    const updated = (await staff.get(`/services/${service.id}`)).json.service;
    expect(updated.items.find((i: { id: number }) => i.id === songItem.id)).toMatchObject({ title: "Psalm 150", songKey: "A" });

    const vocals = sched.services[0].assignments[0];
    expect((await leader.patch(`/app/serving/team-assignments/${vocals.id}`, { memberId: heman.id })).status).toBe(200);
    expect((await leader.post(`/app/serving/teams/${worship.id}/services/${service.id}/assignments`, { positionName: "Keys" })).status).toBe(201);
    const nurserySlot = updated.assignments.find((a: { team: { id: number } | null }) => a.team?.id === nursery.id);
    expect((await leader.patch(`/app/serving/team-assignments/${nurserySlot.id}`, { memberId: heman.id })).status).toBe(403);
    expect((await leader.delete(`/app/serving/team-assignments/${vocals.id}`)).status).toBe(204);

    const final = (await leader.get(`/app/serving/teams/${worship.id}`)).json.services[0].assignments;
    expect(final.map((a: { positionName: string }) => a.positionName)).toEqual(["Vocals", "Keys"]);
  });
});

describe("song spreadsheets", async () => {
  const { guessSongColumns, parseCsv, songRowsFromTable } = await import("../src/shared/csv");
  it("parses CSV and guesses columns", () => {
    const table = parseCsv(
      '﻿Song Title,Artist,CCLI #,Key,Tempo,Tags,Chord Chart,Loop Community Track\r\n"Come, Thou Fount",Robinson,108389,D,90,"hymn; grace",https://x.org/c.pdf,https://loopcommunity.com/en-us/multitracks/x-1\r\n,,,,,,,\r\nNo Link,Someone,,G,fast,,not-a-url,\r\n',
    );
    const [headers, ...rows] = table;
    const columns = guessSongColumns(headers!);
    expect(columns).toEqual(["title", "author", "ccliNumber", "defaultKey", "bpm", "themes", "chartUrl", "loopUrl"]);
    expect(songRowsFromTable(rows, columns)).toEqual([
      expect.objectContaining({ title: "Come, Thou Fount", ccliNumber: "108389", bpm: 90, themes: ["hymn", "grace"], chartUrl: "https://x.org/c.pdf", loopUrl: "https://loopcommunity.com/en-us/multitracks/x-1" }),
      expect.objectContaining({ title: "No Link", bpm: null, chartUrl: null, loopUrl: null }),
    ]);
    expect(parseCsv("Title\tKey\nA \"quoted\" one\tC\n")).toEqual([["Title", "Key"], ['A "quoted" one', "C"]]);
  });

  it("keeps fields a partial update leaves out", async () => {
    const song = (await staff.post("/songs", { title: "Holy, Holy, Holy", themes: ["trinity"], archived: true })).json.song;
    const patched = (await staff.patch(`/songs/${song.id}`, { defaultKey: "D" })).json.song;
    expect(patched).toMatchObject({ themes: ["trinity"], archived: true, defaultKey: "D" });
  });
});
