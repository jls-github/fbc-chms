import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  primaryKey,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import {
  ASSIGNMENT_STATUSES,
  ATTENDANCE_EVENT_TYPES,
  ATTENDANCE_SOURCES,
  MEMBER_STATUSES,
  SERVICE_ITEM_KINDS,
  SERVICE_STATUSES,
  SESSION_KINDS,
  USER_ROLES,
  USER_STATUSES,
} from "@shared/constants";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const memberStatus = pgEnum("member_status", MEMBER_STATUSES);
export const attendanceEventType = pgEnum("attendance_event_type", ATTENDANCE_EVENT_TYPES);
export const userRole = pgEnum("user_role", USER_ROLES);
export const userStatus = pgEnum("user_status", USER_STATUSES);
export const serviceItemKind = pgEnum("service_item_kind", SERVICE_ITEM_KINDS);
export const serviceStatus = pgEnum("service_status", SERVICE_STATUSES);
export const assignmentStatus = pgEnum("assignment_status", ASSIGNMENT_STATUSES);

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export const families = pgTable("families", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  ...timestamps,
});

/**
 * One photo per household, for the church directory. Stored in Postgres so the
 * regular database backups include them; images are resized in the browser
 * before upload, so each is typically 100–300 KB.
 */
export const familyPhotos = pgTable("family_photos", {
  familyId: integer("family_id")
    .primaryKey()
    .references(() => families.id, { onDelete: "cascade" }),
  contentType: text("content_type").notNull(),
  data: bytea("data").notNull(),
  ...timestamps,
});

export const members = pgTable(
  "members",
  {
    id: serial("id").primaryKey(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    email: text("email"),
    phone: text("phone"),
    address1: text("address_1"),
    address2: text("address_2"),
    city: text("city"),
    state: text("state"),
    postalCode: text("postal_code"),
    birthdate: date("birthdate"),
    status: memberStatus("status").notNull().default("guest"),
    isChild: boolean("is_child").notNull().default(false),
    notes: text("notes"),
    /** Allergies, medications, special needs — shown to check-in volunteers and on kids' name tags. */
    medicalNotes: text("medical_notes"),
    /** Leave this person out of the printed church directory. */
    directoryOptOut: boolean("directory_opt_out").notNull().default(false),
    /** What this person shares in the directory (they can change these in the member app). */
    dirShowPhone: boolean("dir_show_phone").notNull().default(true),
    dirShowEmail: boolean("dir_show_email").notNull().default(true),
    dirShowAddress: boolean("dir_show_address").notNull().default(true),
    dirShowBirthday: boolean("dir_show_birthday").notNull().default(true),
    familyId: integer("family_id").references(() => families.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("members_family_id_idx").on(t.familyId),
    index("members_status_idx").on(t.status),
    index("members_name_idx").on(t.lastName, t.firstName),
  ],
);

// ---------------------------------------------------------------------------
// Community groups & ministry teams
// ---------------------------------------------------------------------------

export const groups = pgTable("groups", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  meetingTime: text("meeting_time"),
  meetingLocation: text("meeting_location"),
  description: text("description"),
  ...timestamps,
});

export const groupMemberships = pgTable(
  "group_memberships",
  {
    id: serial("id").primaryKey(),
    groupId: integer("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("group_memberships_group_member_idx").on(t.groupId, t.memberId),
    index("group_memberships_member_idx").on(t.memberId),
  ],
);

export const teams = pgTable("teams", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  leaderId: integer("leader_id").references(() => members.id, { onDelete: "set null" }),
  ...timestamps,
});

export const teamMemberships = pgTable(
  "team_memberships",
  {
    id: serial("id").primaryKey(),
    teamId: integer("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    role: text("role"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("team_memberships_team_member_idx").on(t.teamId, t.memberId),
    index("team_memberships_member_idx").on(t.memberId),
  ],
);

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

export const attendanceReports = pgTable(
  "attendance_reports",
  {
    id: serial("id").primaryKey(),
    eventType: attendanceEventType("event_type").notNull(),
    date: date("date").notNull(),
    attendance: integer("attendance").notNull(),
    notes: text("notes"),
    /** Entered by staff in the app, or submitted by a leader through a report link. */
    source: text("source", { enum: ATTENDANCE_SOURCES }).notNull().default("staff"),
    ...timestamps,
  },
  (t) => [index("attendance_reports_type_date_idx").on(t.eventType, t.date)],
);

/**
 * One shareable, no-login submission link per gathering type. The token is the
 * only thing standing between the internet and the form, so it's long and
 * random; admins can rotate it if a link leaks.
 */
export const reportLinks = pgTable("report_links", {
  eventType: attendanceEventType("event_type").primaryKey(),
  token: text("token").notNull().unique(),
  ...timestamps,
});

// ---------------------------------------------------------------------------
// Kids check-in
// ---------------------------------------------------------------------------

/**
 * One row per child per service day. Every child a household checks in on a
 * given day shares one security code, which is printed on the kids' name tags
 * and on the parent's pickup tag.
 */
export const checkins = pgTable(
  "checkins",
  {
    id: serial("id").primaryKey(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    familyId: integer("family_id").references(() => families.id, { onDelete: "set null" }),
    /** The church's local calendar date (see CHURCH_TIMEZONE), not UTC. */
    serviceDate: date("service_date").notNull(),
    securityCode: text("security_code").notNull(),
    checkedInAt: timestamp("checked_in_at", { withTimezone: true }).notNull().defaultNow(),
    /** Kiosk label or staff email, for the audit trail. */
    checkedInBy: text("checked_in_by"),
    checkedOutAt: timestamp("checked_out_at", { withTimezone: true }),
    checkedOutBy: text("checked_out_by"),
  },
  (t) => [
    uniqueIndex("checkins_member_day_idx").on(t.memberId, t.serviceDate),
    index("checkins_day_code_idx").on(t.serviceDate, t.securityCode),
  ],
);

// ---------------------------------------------------------------------------
// Staff accounts & authentication
// ---------------------------------------------------------------------------

/**
 * Everyone who can sign in: staff (admin/staff/volunteer) and church members
 * using the member app. Members sign in with an email or a phone number, and
 * their account is linked to exactly one person in `members`.
 */
export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    email: text("email"),
    /** Digits only (e.g. "3605550142"), so any formatting matches at sign-in. */
    phone: text("phone"),
    name: text("name"),
    /** Null until an invited account is claimed. */
    passwordDigest: text("password_digest"),
    role: userRole("role").notNull().default("staff"),
    status: userStatus("status").notNull().default("active"),
    memberId: integer("member_id").references(() => members.id, { onDelete: "set null" }),
    /** What a self-signup told us about themselves, for staff to match against the directory. */
    signupFirstName: text("signup_first_name"),
    signupLastName: text("signup_last_name"),
    inviteTokenHash: text("invite_token_hash"),
    inviteExpiresAt: timestamp("invite_expires_at", { withTimezone: true }),
    /** Leave this account out of anonymous usage statistics. */
    usageOptOut: boolean("usage_opt_out").notNull().default(false),
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("users_email_idx").on(sql`lower(${t.email})`),
    uniqueIndex("users_phone_idx").on(t.phone),
    uniqueIndex("users_member_idx").on(t.memberId),
    uniqueIndex("users_invite_token_idx").on(t.inviteTokenHash),
  ],
);

// ---------------------------------------------------------------------------
// Group chat (member app)
// ---------------------------------------------------------------------------

/**
 * Member app chat messages. Every group and every team has a chat; exactly one
 * of groupId / teamId is set.
 */
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: serial("id").primaryKey(),
    groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
    teamId: integer("team_id").references(() => teams.id, { onDelete: "cascade" }),
    /** Null if the author was later removed from the directory. */
    memberId: integer("member_id").references(() => members.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("chat_messages_group_idx").on(t.groupId, t.id),
    index("chat_messages_team_idx").on(t.teamId, t.id),
    check("chat_messages_one_room", sql`num_nonnulls(${t.groupId}, ${t.teamId}) = 1`),
  ],
);

/** How far each person has read in each chat (for unread counts). */
export const chatReads = pgTable(
  "chat_reads",
  {
    id: serial("id").primaryKey(),
    groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
    teamId: integer("team_id").references(() => teams.id, { onDelete: "cascade" }),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    lastReadMessageId: integer("last_read_message_id").notNull().default(0),
  },
  (t) => [
    uniqueIndex("chat_reads_group_member_idx").on(t.groupId, t.memberId),
    uniqueIndex("chat_reads_team_member_idx").on(t.teamId, t.memberId),
    check("chat_reads_one_room", sql`num_nonnulls(${t.groupId}, ${t.teamId}) = 1`),
  ],
);

// ---------------------------------------------------------------------------
// Usage statistics (privacy-preserving; see src/server/lib/usage.ts)
// ---------------------------------------------------------------------------

/** Anonymous daily counters, e.g. ("2026-09-27", "sermon_open", "ggm4jyc", 4). No user identifiers. */
export const usageCounters = pgTable(
  "usage_counters",
  {
    day: date("day").notNull(),
    metric: text("metric").notNull(),
    dimension: text("dimension").notNull().default(""),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.metric, t.dimension] })],
);

/**
 * Who has been active in the *current* day/week/month, as keyed hashes that
 * can't be reversed. Each period has its own random key; when the period ends
 * we keep only the total (usage_active_totals) and delete these rows and the key.
 */
export const usageActives = pgTable(
  "usage_actives",
  {
    period: text("period", { enum: ["day", "week", "month"] }).notNull(),
    periodStart: date("period_start").notNull(),
    platform: text("platform").notNull(),
    visitor: text("visitor").notNull(),
  },
  (t) => [primaryKey({ columns: [t.period, t.periodStart, t.platform, t.visitor] })],
);

export const usageActiveTotals = pgTable(
  "usage_active_totals",
  {
    period: text("period", { enum: ["day", "week", "month"] }).notNull(),
    periodStart: date("period_start").notNull(),
    platform: text("platform").notNull(),
    count: integer("count").notNull(),
  },
  (t) => [primaryKey({ columns: [t.period, t.periodStart, t.platform] })],
);

// ---------------------------------------------------------------------------
// Facebook sermon posts (see src/server/lib/facebook.ts)
// ---------------------------------------------------------------------------

/**
 * One row per week: the Sunday's sermon posted (or not) to the church's
 * Facebook Page. The unique Sunday is what stops a week being posted twice.
 */
export const facebookPosts = pgTable("facebook_posts", {
  id: serial("id").primaryKey(),
  sunday: date("sunday").notNull().unique(),
  status: text("status", { enum: ["posting", "posted", "failed", "skipped", "missing"] }).notNull(),
  sermonId: text("sermon_id"),
  sermonTitle: text("sermon_title"),
  message: text("message"),
  link: text("link"),
  facebookPostId: text("facebook_post_id"),
  error: text("error"),
  attempts: integer("attempts").notNull().default(0),
  /** Who posted or skipped it by hand; null when the weekly job did it. */
  byUserId: integer("by_user_id").references(() => users.id, { onDelete: "set null" }),
  postedAt: timestamp("posted_at", { withTimezone: true }),
  ...timestamps,
});

/** Small key/value store for server-generated settings (e.g. the URL-signing secret). */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/**
 * One row per signed-in browser or mobile device. Only a SHA-256 hash of the
 * token is stored, so a database leak does not leak usable credentials.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    kind: text("kind", { enum: SESSION_KINDS }).notNull(),
    label: text("label"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("sessions_token_hash_idx").on(t.tokenHash), index("sessions_user_idx").on(t.userId)],
);

export const passwordResets = pgTable(
  "password_resets",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("password_resets_token_hash_idx").on(t.tokenHash)],
);

// ---------------------------------------------------------------------------
// Service planning & volunteer scheduling
// ---------------------------------------------------------------------------

export const songs = pgTable(
  "songs",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    author: text("author"),
    ccliNumber: text("ccli_number"),
    defaultKey: text("default_key"),
    bpm: integer("bpm"),
    themes: text("themes").array().notNull().default(sql`'{}'::text[]`),
    chartUrl: text("chart_url"),
    lyricsUrl: text("lyrics_url"),
    youtubeUrl: text("youtube_url"),
    loopUrl: text("loop_url"),
    /** Length of the recording we use, in seconds (read from the Loop link). */
    durationSeconds: integer("duration_seconds"),
    notes: text("notes"),
    archived: boolean("archived").notNull().default(false),
    ...timestamps,
  },
  (t) => [index("songs_title_idx").on(sql`lower(${t.title})`), index("songs_ccli_idx").on(t.ccliNumber)],
);

/** A reusable starting point for a service: its order of service and the volunteer positions it needs. */
export const serviceTemplates = pgTable("service_templates", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  /** HH:MM, church-local. */
  defaultTime: text("default_time"),
  description: text("description"),
  ...timestamps,
});

export const serviceTemplateItems = pgTable(
  "service_template_items",
  {
    id: serial("id").primaryKey(),
    templateId: integer("template_id")
      .notNull()
      .references(() => serviceTemplates.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    kind: serviceItemKind("kind").notNull().default("item"),
    title: text("title").notNull(),
    durationMinutes: integer("duration_minutes"),
    /** The team that owns this part of the service (its leader may edit it). */
    teamId: integer("team_id").references(() => teams.id, { onDelete: "set null" }),
    defaultMemberId: integer("default_member_id").references(() => members.id, { onDelete: "set null" }),
    responsibleText: text("responsible_text"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [index("service_template_items_template_idx").on(t.templateId, t.position)],
);

export const serviceTemplatePositions = pgTable(
  "service_template_positions",
  {
    id: serial("id").primaryKey(),
    templateId: integer("template_id")
      .notNull()
      .references(() => serviceTemplates.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    teamId: integer("team_id").references(() => teams.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    quantity: integer("quantity").notNull().default(1),
    ...timestamps,
  },
  (t) => [index("service_template_positions_template_idx").on(t.templateId)],
);

export const services = pgTable(
  "services",
  {
    id: serial("id").primaryKey(),
    date: date("date").notNull(),
    /** HH:MM, church-local. */
    time: text("time"),
    title: text("title").notNull(),
    templateId: integer("template_id").references(() => serviceTemplates.id, { onDelete: "set null" }),
    status: serviceStatus("status").notNull().default("draft"),
    sermonTitle: text("sermon_title"),
    scripture: text("scripture"),
    seriesName: text("series_name"),
    notes: text("notes"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("services_date_idx").on(t.date)],
);

export const serviceItems = pgTable(
  "service_items",
  {
    id: serial("id").primaryKey(),
    serviceId: integer("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    kind: serviceItemKind("kind").notNull().default("item"),
    title: text("title").notNull(),
    durationMinutes: integer("duration_minutes"),
    teamId: integer("team_id").references(() => teams.id, { onDelete: "set null" }),
    responsibleMemberId: integer("responsible_member_id").references(() => members.id, { onDelete: "set null" }),
    /** Shown when no person is picked, e.g. "Pastor" or "Youth group". */
    responsibleText: text("responsible_text"),
    songId: integer("song_id").references(() => songs.id, { onDelete: "set null" }),
    songKey: text("song_key"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [index("service_items_service_idx").on(t.serviceId, t.position), index("service_items_song_idx").on(t.songId)],
);

/** One volunteer slot on a service. A null member is an open slot that still needs someone. */
export const serviceAssignments = pgTable(
  "service_assignments",
  {
    id: serial("id").primaryKey(),
    serviceId: integer("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    teamId: integer("team_id").references(() => teams.id, { onDelete: "set null" }),
    positionName: text("position_name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    memberId: integer("member_id").references(() => members.id, { onDelete: "set null" }),
    status: assignmentStatus("status").notNull().default("pending"),
    /** SHA-256 of the token in the email's accept/decline link. */
    responseTokenHash: text("response_token_hash").unique(),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    declineNote: text("decline_note"),
    ...timestamps,
  },
  (t) => [index("service_assignments_service_idx").on(t.serviceId), index("service_assignments_member_idx").on(t.memberId)],
);

/** Dates someone can't serve. */
export const blockouts = pgTable(
  "blockouts",
  {
    id: serial("id").primaryKey(),
    memberId: integer("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    note: text("note"),
    ...timestamps,
  },
  (t) => [index("blockouts_member_idx").on(t.memberId, t.startDate), check("blockouts_range_check", sql`${t.endDate} >= ${t.startDate}`)],
);

// ---------------------------------------------------------------------------
// Relations (used by the relational query builder)
// ---------------------------------------------------------------------------

export const familiesRelations = relations(families, ({ many, one }) => ({
  members: many(members),
  photo: one(familyPhotos, { fields: [families.id], references: [familyPhotos.familyId] }),
}));

export const membersRelations = relations(members, ({ one, many }) => ({
  family: one(families, { fields: [members.familyId], references: [families.id] }),
  groupMemberships: many(groupMemberships),
  teamMemberships: many(teamMemberships),
}));

export const groupsRelations = relations(groups, ({ many }) => ({ memberships: many(groupMemberships) }));

export const groupMembershipsRelations = relations(groupMemberships, ({ one }) => ({
  group: one(groups, { fields: [groupMemberships.groupId], references: [groups.id] }),
  member: one(members, { fields: [groupMemberships.memberId], references: [members.id] }),
}));

export const teamsRelations = relations(teams, ({ one, many }) => ({
  leader: one(members, { fields: [teams.leaderId], references: [members.id] }),
  memberships: many(teamMemberships),
}));

export const teamMembershipsRelations = relations(teamMemberships, ({ one }) => ({
  team: one(teams, { fields: [teamMemberships.teamId], references: [teams.id] }),
  member: one(members, { fields: [teamMemberships.memberId], references: [members.id] }),
}));

export const checkinsRelations = relations(checkins, ({ one }) => ({
  member: one(members, { fields: [checkins.memberId], references: [members.id] }),
  family: one(families, { fields: [checkins.familyId], references: [families.id] }),
}));

export const usersRelations = relations(users, ({ many }) => ({ sessions: many(sessions) }));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const songsRelations = relations(songs, ({ many }) => ({ serviceItems: many(serviceItems) }));

export const serviceTemplatesRelations = relations(serviceTemplates, ({ many }) => ({
  items: many(serviceTemplateItems),
  positions: many(serviceTemplatePositions),
}));

export const serviceTemplateItemsRelations = relations(serviceTemplateItems, ({ one }) => ({
  template: one(serviceTemplates, { fields: [serviceTemplateItems.templateId], references: [serviceTemplates.id] }),
  team: one(teams, { fields: [serviceTemplateItems.teamId], references: [teams.id] }),
  defaultMember: one(members, { fields: [serviceTemplateItems.defaultMemberId], references: [members.id] }),
}));

export const serviceTemplatePositionsRelations = relations(serviceTemplatePositions, ({ one }) => ({
  template: one(serviceTemplates, { fields: [serviceTemplatePositions.templateId], references: [serviceTemplates.id] }),
  team: one(teams, { fields: [serviceTemplatePositions.teamId], references: [teams.id] }),
}));

export const servicesRelations = relations(services, ({ one, many }) => ({
  template: one(serviceTemplates, { fields: [services.templateId], references: [serviceTemplates.id] }),
  items: many(serviceItems),
  assignments: many(serviceAssignments),
}));

export const serviceItemsRelations = relations(serviceItems, ({ one }) => ({
  service: one(services, { fields: [serviceItems.serviceId], references: [services.id] }),
  team: one(teams, { fields: [serviceItems.teamId], references: [teams.id] }),
  responsible: one(members, { fields: [serviceItems.responsibleMemberId], references: [members.id] }),
  song: one(songs, { fields: [serviceItems.songId], references: [songs.id] }),
}));

export const serviceAssignmentsRelations = relations(serviceAssignments, ({ one }) => ({
  service: one(services, { fields: [serviceAssignments.serviceId], references: [services.id] }),
  team: one(teams, { fields: [serviceAssignments.teamId], references: [teams.id] }),
  member: one(members, { fields: [serviceAssignments.memberId], references: [members.id] }),
}));

export const blockoutsRelations = relations(blockouts, ({ one }) => ({
  member: one(members, { fields: [blockouts.memberId], references: [members.id] }),
}));
