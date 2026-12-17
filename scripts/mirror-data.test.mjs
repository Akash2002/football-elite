import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

test("daily refresh retains a failed lookup's history and retries only that player", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "football-elite-mirror-"));
  const argv = process.argv;
  t.after(async () => {
    process.argv = argv;
    await rm(root, { recursive: true, force: true });
  });

  // One failed lookup among 30 is below the mirror's 5% publish threshold.
  const elements = Array.from({ length: 30 }, (_, i) => ({
    id: i + 1, total_points: 10, minutes: 90, bps: 5, event_points: 2, team: 1,
  }));
  const old = { line: "10|90|5|2|1|0", history: [{ round: 14 }] };
  let previous = {
    fullAt: new Date(Date.now() - 25 * 60 * 60_000).toISOString(),
    players: Object.fromEntries(elements.map(({ id }) => [id, old])),
  };
  const requests = [];
  let fail = true;
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.hostname === "previous.example") {
      assert.equal(url.pathname, "/data/fpl/histories.json");
      return Response.json(previous);
    }
    if (url.hostname === "fantasy.premierleague.com") {
      if (url.pathname === "/api/bootstrap-static/") return Response.json({ elements, events: [] });
      if (url.pathname === "/api/fixtures/") return Response.json([]);
      const match = url.pathname.match(/^\/api\/element-summary\/(\d+)\/$/);
      assert.ok(match, "unexpected FPL request: " + url);
      const id = Number(match[1]);
      requests.push(id);
      if (fail && id === 1) return new Response(null, { status: 503 });
      return Response.json({ history: [{ round: 15 }] });
    }
    if (url.hostname === "api.premierleague.com") return Response.json({});
    assert.ok(["www.fantasyfootballscout.co.uk", "www.transfermarkt.com"].includes(url.hostname));
    return new Response("<html></html>");
  });

  async function run(name) {
    const out = path.join(root, name);
    process.argv = [argv[0], "mirror-data.mjs", out, "https://previous.example"];
    await import("./mirror-data.mjs?" + name);
    const read = async (file) => JSON.parse(await readFile(path.join(out, file), "utf8"));
    return { pack: await read("fpl/histories.json"), readPlayer: () => read("fpl/element-summary/1.json") };
  }

  const first = await run("daily");
  assert.equal(Object.keys(first.pack.players).length, elements.length);
  assert.ok(Date.parse(first.pack.fullAt) > Date.parse(previous.fullAt));
  assert.deepEqual(first.pack.players[1], { ...old, needsRefresh: true });
  assert.deepEqual(await first.readPlayer(), { history: old.history });
  assert.equal(new Set(requests).size, elements.length);

  previous = first.pack;
  requests.length = 0;
  fail = false;
  const next = await run("retry");
  assert.deepEqual(requests, [1]);
  assert.equal(next.pack.fullAt, first.pack.fullAt);
  assert.deepEqual(next.pack.players[1], { line: old.line, history: [{ round: 15 }] });
  assert.deepEqual(await next.readPlayer(), { history: [{ round: 15 }] });
});
