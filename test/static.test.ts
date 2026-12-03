import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app";

let dir: string;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "fbc-static-"));
  await mkdir(join(dir, "assets"));
  await writeFile(join(dir, "index.html"), "<!doctype html><title>FBC</title>");
  await writeFile(join(dir, "assets", "main-abc123.js"), "console.log(1)");
  app = createApp({} as Parameters<typeof createApp>[0], { staticDir: dir });
});

afterAll(() => rm(dir, { recursive: true, force: true }));

describe("static web app", () => {
  it("never lets browsers cache the HTML shell, so a deploy's new chunks are picked up", async () => {
    for (const path of ["/", "/index.html", "/directory"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("Cache-Control"), path).toBe("no-cache");
    }
  });

  it("caches hashed assets forever and 404s missing ones from an older build", async () => {
    const res = await app.request("/assets/main-abc123.js");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect((await app.request("/assets/directory-OLD.js")).status).toBe(404);
  });
});
