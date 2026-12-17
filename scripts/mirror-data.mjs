// Copies the public data the web version needs into <out>, because a web page cannot call
// those sources itself. Run by .github/workflows/pages.yml on a schedule.
//
//   node scripts/mirror-data.mjs <out> [previous-site-url]
//
// Player histories only change when a player's club plays, so they are carried over from the
// previously published copy unless the player's season line has changed (or once a day).
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const out = process.argv[2];
const previousSite = process.argv[3]?.replace(/\/$/, "");
if (!out) throw new Error("Usage: mirror-data.mjs <out> [previous-site-url]");
const FPL = "https://fantasy.premierleague.com/api";
const agent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(url, { text = false, tries = 4 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers: { "user-agent": agent, accept: text ? "text/html" : "application/json" }, signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(`${response.status}`);
      return text ? await response.text() : await response.json();
    } catch (error) {
      if (attempt >= tries) throw new Error(`${url}: ${error.message}`);
      await wait(800 * attempt * attempt);
    }
  }
}
async function save(file, value) {
  const target = path.join(out, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, typeof value === "string" ? value : JSON.stringify(value));
}
async function pool(items, size, job) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) await job(items[next++]);
  }));
}

const started = Date.now();
const [bootstrap, fixtures] = await Promise.all([get(`${FPL}/bootstrap-static/`), get(`${FPL}/fixtures/`)]);
await save("fpl/bootstrap-static.json", bootstrap);
await save("fpl/fixtures.json", fixtures);

// Points by fixture for every gameweek that has kicked off.
const played = bootstrap.events.filter((event) => fixtures.some((f) => f.event === event.id && f.started)).map((event) => event.id);
await pool(played, 4, async (id) => save(`fpl/event/${id}/live.json`, await get(`${FPL}/event/${id}/live/`)));

// Player histories: the app reads only each player's match list.
let previous = null;
if (previousSite) previous = await get(`${previousSite}/data/fpl/histories.json`, { tries: 1 }).catch(() => null);
const dayOld = !previous?.fullAt || Date.now() - Date.parse(previous.fullAt) > 24 * 3600_000;
const startedByTeam = new Map();
for (const f of fixtures) if (f.started) for (const team of [f.team_h, f.team_a]) startedByTeam.set(team, (startedByTeam.get(team) ?? 0) + 1);
const line = (e) => [e.total_points, e.minutes, e.bps, e.event_points, e.team, startedByTeam.get(e.team) ?? 0].join("|");
const pack = { fullAt: dayOld ? new Date().toISOString() : previous.fullAt, players: {} };
const failed = [];
let fetched = 0;
await pool(bootstrap.elements, 8, async (element) => {
  const kept = previous?.players?.[element.id];
  if (!dayOld && kept && !kept.needsRefresh && kept.line === line(element)) {
    pack.players[element.id] = kept;
    return;
  }
  try {
    const summary = await get(`${FPL}/element-summary/${element.id}/`);
    pack.players[element.id] = { line: line(element), history: summary.history };
    fetched++;
  } catch (error) {
    // Keep serving the last good history and retry it on the next run.
    if (kept) pack.players[element.id] = { ...kept, needsRefresh: true };
    failed.push(`${element.id}: ${error.message}`);
  }
});
if (failed.length > bootstrap.elements.length * 0.05) throw new Error(`Too many player histories failed (${failed.length}):\n${failed.slice(0, 10).join("\n")}`);
await save("fpl/histories.json", pack);
for (const [id, player] of Object.entries(pack.players)) await save(`fpl/element-summary/${id}.json`, { history: player.history });

// ESPN: scoreboards (bookmaker prices for the coming fixtures, and each played match's id) and
// the lineups of played matches. Played days never change, so they are fetched once and then
// carried over, trimmed to the fields the app reads.
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1";
const espnNotes = [];
try {
  const kept = (previousSite && (await get(`${previousSite}/data/espn/played.json`, { tries: 1 }).catch(() => null))) || {};
  const playedDays = { boards: kept.boards ?? {}, lineups: kept.lineups ?? {} };
  const day = (f) => f.kickoff_time?.slice(0, 10).replaceAll("-", "");
  const days = [...new Set(fixtures.map(day).filter(Boolean))].sort();
  const now = Date.now();
  const done = days.filter((d) => fixtures.filter((f) => day(f) === d).every((f) => f.finished));
  const open = days.filter((d) => !done.includes(d) && fixtures.some((f) => day(f) === d && Date.parse(f.kickoff_time) < now + 15 * 86400_000));
  const trimBoard = (board) => ({
    events: (board.events ?? []).map((e) => ({
      id: e.id,
      competitions: (e.competitions ?? []).slice(0, 1).map((c) => ({
        status: { type: { completed: c.status?.type?.completed, state: c.status?.type?.state } },
        competitors: (c.competitors ?? []).map((side) => ({ homeAway: side.homeAway, team: { displayName: side.team?.displayName } })),
      })),
    })),
  });
  const person = (p) => (p?.athlete?.displayName ? { athlete: { displayName: p.athlete.displayName } } : undefined);
  const trimSummary = (summary) => ({
    rosters: (summary.rosters ?? []).map((r) => ({
      homeAway: r.homeAway,
      formation: r.formation,
      roster: (r.roster ?? []).map((p) => ({ starter: p.starter, subbedIn: p.subbedIn, athlete: person(p)?.athlete, position: { abbreviation: p.position?.abbreviation }, subbedInFor: person(p.subbedInFor) })),
    })),
  });
  await pool(done.filter((d) => !playedDays.boards[d]), 4, async (d) => {
    try {
      const board = trimBoard(await get(`${ESPN}/scoreboard?dates=${d}`, { tries: 2 }));
      // Kept for good only once every match that day is marked complete.
      if (board.events.length && board.events.every((e) => e.competitions[0]?.status.type.completed)) playedDays.boards[d] = board;
      else await save(`espn/scoreboard/${d}.json`, board);
    } catch (error) { espnNotes.push(error.message); }
  });
  await pool(open, 4, async (d) => {
    try { await save(`espn/scoreboard/${d}.json`, await get(`${ESPN}/scoreboard?dates=${d}`, { tries: 2 })); }
    catch (error) { espnNotes.push(error.message); }
  });
  const matches = Object.values(playedDays.boards).flatMap((board) => board.events.map((e) => e.id)).filter((id) => /^\d+$/.test(id));
  await pool(matches.filter((id) => !playedDays.lineups[id]), 4, async (id) => {
    try {
      const summary = trimSummary(await get(`${ESPN}/summary?event=${id}`, { tries: 2 }));
      if (summary.rosters.length) playedDays.lineups[id] = summary;
    } catch (error) { espnNotes.push(error.message); }
  });
  for (const [d, board] of Object.entries(playedDays.boards)) await save(`espn/scoreboard/${d}.json`, board);
  for (const [id, summary] of Object.entries(playedDays.lineups)) await save(`espn/summary/${id}.json`, summary);
  await save("espn/played.json", playedDays);
  console.log(`ESPN: ${Object.keys(playedDays.boards).length} played days, ${Object.keys(playedDays.lineups).length} lineups, ${open.length} open days`);
} catch (error) {
  espnNotes.push(`ESPN copy failed: ${error.message}`);
}

// News and injury tables are extras: the app says so when one is missing.
const extras = {
  "scout-news.json": () => get("https://api.premierleague.com/content/premierleague/EN?contentTypes=TEXT&offset=0&limit=60&tagNames=label%3AFantasy%20Premier%20League&onlyRestrictedContent=false", { tries: 2 }),
  "injury-scout.html": () => get("https://www.fantasyfootballscout.co.uk/fantasy-football-injuries", { text: true, tries: 2 }),
  "injury-transfermarkt.html": () => get("https://www.transfermarkt.com/premier-league/verletztespieler/wettbewerb/GB1", { text: true, tries: 2 }),
};
const missing = [];
for (const [file, read] of Object.entries(extras)) {
  try {
    await save(file, await read());
  } catch (error) {
    // Keep the last published copy when the source refuses this run.
    const kept = previousSite && (await get(`${previousSite}/data/${file}`, { text: true, tries: 1 }).catch(() => null));
    if (kept) await save(file, kept);
    missing.push(`${file}: ${error.message}${kept ? " (kept the previous copy)" : ""}`);
  }
}

await save("meta.json", { updatedAt: new Date().toISOString(), players: bootstrap.elements.length, gameweeks: played.length });
console.log(`Copied ${bootstrap.elements.length} players (${fetched} histories fetched, ${failed.length} failed), ${played.length} gameweeks in ${Math.round((Date.now() - started) / 1000)}s`);
for (const note of [...failed.slice(0, 10), ...espnNotes.slice(0, 10), ...missing]) console.log(`  ! ${note}`);
