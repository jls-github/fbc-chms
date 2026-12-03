import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { parseLoopDuration, songMinutes } from "../src/server/lib/loop";
import { createTestContext } from "./helpers";

/** Just the shape Loop embeds: each recording's slug, then (later) its length. */
const track = (slug: string, seconds: number) => `{"slug":"${slug}","audio":{"peaks":[0,1],"duration":${seconds}},"sampleDuration":90,"duration":"${seconds}"}`;
const page = (...tracks: string[]) => `<html><script>window.__DATA__={"items":[${tracks.join(",")}]}</script></html>`;

describe("parseLoopDuration", () => {
  it("reads the multitrack the link points at", () => {
    const html = page(track("great-is-thy-faithfulness-by-loop-community-32931", 243.57), track("great-is-thy-faithfulness-by-shane-and-shane-3312", 275.33));
    expect(parseLoopDuration(html, "https://loopcommunity.com/multitracks/great-is-thy-faithfulness-by-loop-community-32931")).toBe(244);
  });

  it("on a song page, prefers the same artist, then the same song", () => {
    const html = page(
      track("joy-to-the-world-joyful-joyful-by-cinepraise-productions-19458", 273.1),
      track("joy-to-the-world-joyful-joyful-by-the-worship-initiative-12112", 278.1),
    );
    expect(parseLoopDuration(html, "https://loopcommunity.com/songs/joy-to-the-world-joyful-joyful-by-the-worship-initiative-7780")).toBe(278);
    const other = page(track("other-song-by-the-worship-initiative-1", 100), track("o-holy-night-by-shane-and-shane-3856", 367.1));
    expect(parseLoopDuration(other, "https://loopcommunity.com/songs/o-holy-night-by-the-worship-initiative-1863")).toBe(367);
  });

  it("reads links with a locale in the path", () => {
    const html = page(track("way-maker-by-loop-community-14095", 301.2));
    expect(parseLoopDuration(html, "https://loopcommunity.com/en-us/multitracks/way-maker-by-loop-community-14095")).toBe(301);
    expect(parseLoopDuration(html, "https://loopcommunity.com/en-us/search?q=Way+Maker")).toBeNull();
  });

  it("gives up rather than guess a different song", () => {
    const html = page(track("way-maker-by-leeland-1", 300));
    expect(parseLoopDuration(html, "https://loopcommunity.com/songs/great-are-you-lord-by-all-sons-and-daughters-2")).toBeNull();
    expect(parseLoopDuration(html, "https://example.com/songs/way-maker-by-leeland-1")).toBeNull();
  });

  it("rounds song minutes up", () => {
    expect([songMinutes(240), songMinutes(241), songMinutes(367), songMinutes(null)]).toEqual([4, 5, 7, null]);
  });
});

const ctx = await createTestContext();
let staff: Awaited<ReturnType<typeof ctx.signIn>>;
beforeEach(async () => {
  await ctx.reset();
  staff = await ctx.signIn("office@test.org", "admin");
});
afterAll(() => ctx.close());

const LOOP = "https://loopcommunity.com/songs/o-holy-night-by-the-worship-initiative-1863";

describe("song lengths", () => {
  it("reads a new song's length from its Loop link unless one is given", async () => {
    ctx.loopLengths.set(LOOP, 367);
    const looked = (await staff.post("/songs", { title: "O Holy Night", loopUrl: LOOP })).json.song;
    expect(looked.durationSeconds).toBe(367);
    const given = (await staff.post("/songs", { title: "O Holy Night (short)", loopUrl: LOOP, durationSeconds: 200 })).json.song;
    expect(given.durationSeconds).toBe(200);
    const none = (await staff.post("/songs", { title: "No link" })).json.song;
    expect(none.durationSeconds).toBeNull();
  });

  it("reads it again when the Loop link changes", async () => {
    const song = (await staff.post("/songs", { title: "O Holy Night" })).json.song;
    ctx.loopLengths.set(LOOP, 367);
    expect((await staff.patch(`/songs/${song.id}`, { loopUrl: LOOP })).json.song.durationSeconds).toBe(367);
    expect((await staff.patch(`/songs/${song.id}`, { durationSeconds: 300 })).json.song.durationSeconds).toBe(300);
  });

  it("plans a picked song's minutes from its length, rounded up", async () => {
    ctx.loopLengths.set(LOOP, 367);
    const song = (await staff.post("/songs", { title: "O Holy Night", loopUrl: LOOP })).json.song;
    const service = (await staff.post("/services", { date: "2030-12-24", title: "Christmas Eve" })).json.service;
    await staff.post(`/services/${service.id}/items`, { kind: "song", title: "Song", songId: song.id });
    await staff.post(`/services/${service.id}/items`, { kind: "song", title: "Song" });
    let items = (await staff.get(`/services/${service.id}`)).json.service.items;
    expect(items.map((i: { durationMinutes: number | null }) => i.durationMinutes)).toEqual([7, null]);
    await staff.patch(`/services/${service.id}/items/${items[1].id}`, { songId: song.id });
    items = (await staff.get(`/services/${service.id}`)).json.service.items;
    expect(items[1]).toMatchObject({ title: "O Holy Night", durationMinutes: 7 });
    // Minutes given by hand win.
    await staff.patch(`/services/${service.id}/items/${items[1].id}`, { songId: song.id, durationMinutes: 5 });
    expect((await staff.get(`/services/${service.id}`)).json.service.items[1].durationMinutes).toBe(5);
  });
});
