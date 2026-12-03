/** Demo data for local development. Never run against real church data. */
import { count, eq } from "drizzle-orm";
import type { MemberStatus } from "@shared/constants";
import { hashPassword } from "../auth/crypto";
import { addDays, createService, today } from "../lib/services";
import type { Db } from "./client";
import * as s from "./schema";

/** Local dev login. Override with DEV_ADMIN_EMAIL / DEV_ADMIN_PASSWORD. */
export const DEV_ADMIN = {
  email: process.env.DEV_ADMIN_EMAIL ?? "admin@example.com",
  password: process.env.DEV_ADMIN_PASSWORD ?? "changeme123",
};

type Person = [first: string, status: MemberStatus, birthdate: string | null, child?: boolean];

const HOUSEHOLDS: { name: string; city: string; people: Person[] }[] = [
  { name: "Anderson", city: "Enumclaw", people: [["David", "active", "1979-03-14"], ["Rachel", "active", "1981-10-02"], ["Micah", "active", "2014-06-21", true], ["Lydia", "active", "2017-01-09", true]] },
  { name: "Brooks", city: "Buckley", people: [["Marcus", "active", "1968-11-30"], ["Denise", "active", "1970-05-17"]] },
  { name: "Castillo", city: "Enumclaw", people: [["Javier", "active", "1985-08-08"], ["Maria", "active", "1987-02-25"], ["Sofia", "active", "2019-09-12", true]] },
  { name: "Dawson", city: "Black Diamond", people: [["Eli", "prospective", "1992-12-01"], ["Hannah", "prospective", "1993-04-19"]] },
  { name: "Ellison", city: "Enumclaw", people: [["Grace", "active", "1955-07-04"]] },
  { name: "Fischer", city: "Auburn", people: [["Thomas", "active", "1976-01-22"], ["Anna", "active", "1978-09-30"], ["Caleb", "active", "2010-03-03", true], ["Noah", "active", "2012-11-15", true], ["Ruth", "active", "2016-08-27", true]] },
  { name: "Garcia", city: "Enumclaw", people: [["Luis", "guest", null], ["Elena", "guest", null]] },
  { name: "Harper", city: "Buckley", people: [["Nathan", "active", "1988-06-06"], ["Leah", "active", "1990-12-24"], ["Ezra", "active", "2021-02-14", true]] },
  { name: "Iverson", city: "Enumclaw", people: [["Paul", "inactive", "1960-10-10"], ["Susan", "inactive", "1962-03-08"]] },
  { name: "Jensen", city: "Enumclaw", people: [["Karl", "active", "1983-04-11"], ["Beth", "active", "1984-08-03"]] },
  { name: "Kim", city: "Maple Valley", people: [["Daniel", "prospective", "1995-05-05"]] },
  { name: "Lawson", city: "Enumclaw", people: [["Owen", "guest", null]] },
];

const GROUPS = [
  { name: "Tuesday Night Group", meetingTime: "Tuesdays, 7:00 PM", meetingLocation: "Anderson home", members: ["David Anderson", "Rachel Anderson", "Javier Castillo", "Maria Castillo", "Grace Ellison"] },
  { name: "Young Families", meetingTime: "Sundays, 5:00 PM", meetingLocation: "Fellowship Hall", members: ["Nathan Harper", "Leah Harper", "Karl Jensen"] },
  { name: "Men's Breakfast", meetingTime: "Saturdays, 7:30 AM", meetingLocation: "Mt. Peak Café", members: ["Marcus Brooks", "Thomas Fischer"] },
  { name: "Women's Bible Study", meetingTime: "Wednesdays, 10:00 AM", meetingLocation: "Room 3", members: ["Denise Brooks", "Anna Fischer"] },
];

const TEAMS = [
  { name: "Worship", leader: "Nathan Harper", members: [["Nathan Harper", "Guitar"], ["Leah Harper", "Vocals"], ["Karl Jensen", "Bass"]] },
  { name: "Children's Ministry", leader: "Rachel Anderson", members: [["Rachel Anderson", "Coordinator"], ["Maria Castillo", "Nursery"], ["Beth Jensen", "Pre-K teacher"]] },
  { name: "Hospitality", leader: "Denise Brooks", members: [["Denise Brooks", "Lead"], ["Grace Ellison", "Coffee"]] },
  { name: "Tech & Media", leader: "Thomas Fischer", members: [["Thomas Fischer", "Slides"], ["Javier Castillo", "Livestream"]] },
  { name: "Deacons", leader: "Marcus Brooks", members: [["Marcus Brooks", "Chair"], ["David Anderson", null]] },
] as const;

export async function seed(db: Db) {
  const [existing] = await db.select({ n: count() }).from(s.members);
  if ((existing?.n ?? 0) > 0) {
    console.info("Database already has members; skipping demo data.");
  } else {
    await db.transaction(async (tx) => {
      const ids = new Map<string, number>();
      for (const [i, h] of HOUSEHOLDS.entries()) {
        const [family] = await tx.insert(s.families).values({ name: `The ${h.name} Family` }).returning();
        for (const [first, status, birthdate, child] of h.people) {
          const [m] = await tx
            .insert(s.members)
            .values({
              firstName: first,
              lastName: h.name,
              status,
              birthdate,
              isChild: child ?? false,
              familyId: family!.id,
              city: h.city,
              state: "WA",
              postalCode: "98022",
              address1: `${100 + i * 37} ${["Cole St", "Griffin Ave", "Roosevelt Ave", "Porter St"][i % 4]}`,
              email: child ? null : `${first}.${h.name}@example.com`.toLowerCase(),
              phone: child ? null : `(360) 555-${String(1000 + i * 111).slice(0, 4)}`,
            })
            .returning();
          ids.set(`${first} ${h.name}`, m!.id);
        }
      }
      for (const g of GROUPS) {
        const [group] = await tx.insert(s.groups).values({ name: g.name, meetingTime: g.meetingTime, meetingLocation: g.meetingLocation }).returning();
        await tx.insert(s.groupMemberships).values(g.members.map((n) => ({ groupId: group!.id, memberId: ids.get(n)! })));
      }
      for (const t of TEAMS) {
        const [team] = await tx.insert(s.teams).values({ name: t.name, leaderId: ids.get(t.leader) }).returning();
        await tx
          .insert(s.teamMemberships)
          .values(t.members.map(([n, role]) => ({ teamId: team!.id, memberId: ids.get(n)!, role })));
      }
      // Six months of Sundays with a gentle upward trend.
      const sunday = new Date();
      sunday.setUTCDate(sunday.getUTCDate() - sunday.getUTCDay());
      const reports = [];
      for (let w = 25; w >= 0; w--) {
        const d = new Date(sunday);
        d.setUTCDate(d.getUTCDate() - w * 7);
        const date = d.toISOString().slice(0, 10);
        reports.push({ eventType: "sunday_service" as const, date, attendance: Math.round(78 + (25 - w) * 0.8 + Math.sin(w * 1.7) * 6) });
        if (w % 2 === 0) reports.push({ eventType: "community_group" as const, date, attendance: 28 + (w % 5) });
      }
      await tx.insert(s.attendanceReports).values(reports);
    });
    console.info("Loaded demo households, groups, teams and attendance.");
  }

  await seedPlanning(db);

  const [users] = await db.select({ n: count() }).from(s.users);
  if ((users?.n ?? 0) === 0) {
    await db.insert(s.users).values({
      email: DEV_ADMIN.email,
      name: "Demo Admin",
      role: "admin",
      passwordDigest: await hashPassword(DEV_ADMIN.password),
    });
    console.info(`Created dev admin ${DEV_ADMIN.email} (password set in src/server/db/seed.ts or DEV_ADMIN_PASSWORD).`);
  }
}

const SONGS = [
  { title: "Be Thou My Vision", author: "Traditional Irish", ccliNumber: "30639", defaultKey: "D", themes: ["hymn", "devotion"] },
  { title: "In Christ Alone", author: "Keith Getty, Stuart Townend", ccliNumber: "3350395", defaultKey: "D", themes: ["gospel", "assurance"] },
  { title: "Come Thou Fount", author: "Robert Robinson", ccliNumber: "108389", defaultKey: "D", themes: ["hymn", "grace"] },
  { title: "Great Is Thy Faithfulness", author: "Thomas Chisholm", ccliNumber: "18723", defaultKey: "D", themes: ["hymn", "faithfulness"] },
  { title: "Doxology", author: "Thomas Ken", ccliNumber: null, defaultKey: "G", themes: ["hymn", "benediction"] },
  { title: "Behold Our God", author: "Jonathan Baird, Meghan Baird, Ryan Baird, Stephen Altrogge", ccliNumber: "5856906", defaultKey: "A", themes: ["majesty"] },
];

/** A Sunday template, a small song library and the next three Sundays (demo only). */
async function seedPlanning(db: Db) {
  const [existing] = await db.select({ n: count() }).from(s.songs);
  if ((existing?.n ?? 0) > 0) return;
  const songIds = await db.insert(s.songs).values(SONGS).returning({ id: s.songs.id, title: s.songs.title, key: s.songs.defaultKey });
  const team = async (name: string) => (await db.select().from(s.teams).where(eq(s.teams.name, name)))[0] ?? null;
  const worship = await team("Worship");
  const kids = await team("Children's Ministry");
  const hospitality = await team("Hospitality");
  const tech = await team("Tech & Media");
  const [template] = await db.insert(s.serviceTemplates).values({ name: "Sunday Morning", defaultTime: "10:30", description: "Our regular Sunday service." }).returning();
  const items: { kind: "header" | "item" | "song"; title: string; durationMinutes?: number; teamId?: number | null; responsibleText?: string }[] = [
    { kind: "header", title: "Gathering" },
    { kind: "item", title: "Welcome & announcements", durationMinutes: 4, responsibleText: "Pastor" },
    { kind: "song", title: "Song", durationMinutes: 4, teamId: worship?.id },
    { kind: "song", title: "Song", durationMinutes: 4, teamId: worship?.id },
    { kind: "item", title: "Scripture reading", durationMinutes: 3 },
    { kind: "song", title: "Song", durationMinutes: 5, teamId: worship?.id },
    { kind: "header", title: "The Word" },
    { kind: "item", title: "Sermon", durationMinutes: 35, responsibleText: "Pastor" },
    { kind: "header", title: "Response" },
    { kind: "song", title: "Song", durationMinutes: 4, teamId: worship?.id },
    { kind: "item", title: "Benediction", durationMinutes: 1, responsibleText: "Pastor" },
  ];
  await db.insert(s.serviceTemplateItems).values(items.map((it, i) => ({ ...it, templateId: template!.id, position: i })));
  const positions = [
    { teamId: worship?.id, name: "Vocals", quantity: 2 },
    { teamId: worship?.id, name: "Guitar", quantity: 1 },
    { teamId: kids?.id, name: "Nursery (0–2)", quantity: 2 },
    { teamId: kids?.id, name: "Children's Church teacher", quantity: 1 },
    { teamId: hospitality?.id, name: "Greeter", quantity: 2 },
    { teamId: tech?.id, name: "Slides", quantity: 1 },
  ];
  await db.insert(s.serviceTemplatePositions).values(positions.map((p, i) => ({ ...p, teamId: p.teamId ?? null, templateId: template!.id, sortOrder: i })));

  let sunday = addDays(today(), 1);
  while (new Date(`${sunday}T00:00:00Z`).getUTCDay() !== 0) sunday = addDays(sunday, 1);
  const roster = await db.select({ id: s.members.id, first: s.members.firstName, last: s.members.lastName }).from(s.members);
  const person = (name: string) => roster.find((m) => `${m.first} ${m.last}` === name)?.id ?? null;
  const fill: Record<string, string[]> = {
    Vocals: ["Leah Harper"],
    Guitar: ["Nathan Harper"],
    "Nursery (0–2)": ["Maria Castillo"],
    "Children's Church teacher": ["Beth Jensen"],
    Greeter: ["Denise Brooks", "Grace Ellison"],
    Slides: ["Thomas Fischer"],
  };
  for (let week = 0; week < 3; week++) {
    const service = await createService(db, {
      date: addDays(sunday, week * 7),
      templateId: template!.id,
      sermonTitle: ["The Good Shepherd", "The Door of the Sheep", "Life to the Full"][week],
      scripture: ["John 10:1–6", "John 10:7–10", "John 10:11–18"][week],
      seriesName: "I Am",
    });
    if (week > 0) continue; // leave later weeks for the scheduler to fill
    const slots = await db.select().from(s.serviceAssignments).where(eq(s.serviceAssignments.serviceId, service.id));
    const used = new Map<string, number>();
    for (const slot of slots) {
      const n = used.get(slot.positionName) ?? 0;
      used.set(slot.positionName, n + 1);
      const who = fill[slot.positionName]?.[n];
      if (who) await db.update(s.serviceAssignments).set({ memberId: person(who), status: n === 0 ? "accepted" : "pending" }).where(eq(s.serviceAssignments.id, slot.id));
    }
    const songItems = await db.select().from(s.serviceItems).where(eq(s.serviceItems.serviceId, service.id));
    let k = 0;
    for (const item of songItems.filter((i) => i.kind === "song").sort((a, b) => a.position - b.position)) {
      const song = songIds[k++ % songIds.length]!;
      await db.update(s.serviceItems).set({ songId: song.id, title: song.title, songKey: song.key }).where(eq(s.serviceItems.id, item.id));
    }
  }
  console.info("Loaded a demo service template, songs and the next three Sundays.");
}
