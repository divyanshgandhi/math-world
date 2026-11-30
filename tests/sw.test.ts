import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GET } from "../src/app/sw-off/route";

const sw = readFileSync(path.join(process.cwd(), "public", "sw.js"), "utf8");

describe("offline worker", () => {
  afterEach(() => {
    delete process.env.MW_SW_OFF;
  });

  it("is valid script and names every cache with the build id", () => {
    expect(() => new Function(sw)).not.toThrow();
    for (const name of ["PAGES", "STATIC", "VOICE", "API"]) expect(sw).toMatch(new RegExp(`const ${name} = \`mw-\\w+-\\$\\{BUILD\\}\``));
  });

  it("never keeps /api except GET /api/player", () => {
    expect(sw).not.toMatch(/\/api\/voice[^\n]*put/);
    expect(sw).toContain('if (url.pathname === "/api/player") e.respondWith(lastGoodPlayer(req));');
  });

  it("kill switch answers 204 normally and 200 when MW_SW_OFF=1", async () => {
    expect((await GET()).status).toBe(204);
    process.env.MW_SW_OFF = "1";
    expect((await GET()).status).toBe(200);
  });
});
