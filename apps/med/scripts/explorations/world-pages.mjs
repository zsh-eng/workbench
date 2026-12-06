// The demo world's pages: dashboards in the folder beside the world's
// settings, so the Dashboards page has something to open, and a GitHub CLI of
// its own for the Pull requests page. The dashboards' panels read rows
// written in the file, and the fake gh answers from fixtures, so nothing
// here reaches Grafana, GitHub, or the network.
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A semidiurnal tide: two highs and two lows in about 24 hours 50 minutes. */
const TIDE_PERIOD = 12.42 * HOUR;

/** The height at a station, in metres, at `at`. */
const height = (mean, amplitude, lag, at) =>
  Math.round((mean + amplitude * Math.sin((2 * Math.PI * (at - lag)) / TIDE_PERIOD)) * 100) / 100;

/** The last day of heights at two stations, every half hour, as CSV rows. */
function heights(now, indent) {
  const end = Math.floor(now / (30 * MINUTE)) * 30 * MINUTE;
  const rows = ["time,Brest,Plymouth"];
  for (let at = end - 24 * HOUR; at <= end; at += 30 * MINUTE)
    rows.push(
      `${new Date(at).toISOString()},${height(4.1, 2.9, 0, at)},${height(3.3, 2.2, HOUR, at)}`,
    );
  return rows.map((row) => indent + row).join("\n");
}

/** The last day of one station's heights, every hour, for a stat's line. */
function stationHeights(now, indent) {
  const end = Math.floor(now / HOUR) * HOUR;
  const rows = ["time,height"];
  for (let at = end - 24 * HOUR; at <= end; at += HOUR)
    rows.push(`${new Date(at).toISOString()},${height(4.1, 2.9, 0, at)}`);
  return rows.map((row) => indent + row).join("\n");
}

const tides = (now) => `title: Tide stations
description: Heights at the stations that tide knows, as its model predicts them.
range: now-24h
inputs:
  station: { type: choice, options: [Brest, Plymouth, Bergen, Lisbon], default: Brest }
  units: [m, ft]
views:
  - name: Overview
    panels:
      - rows: |
${stationHeights(now, "          ")}
        type: stat
        title: Height now
        unit: m
        width: quarter
      - rows: |
          label,value
          Brest,6.9
          Plymouth,5.0
          Bergen,1.4
          Lisbon,3.1
        type: bars
        title: Range today
        unit: m
        highlight: \${station}
        width: 4
      - rows: |
${heights(now, "          ")}
        title: Water height
        subtitle: The last day, every half hour
        unit: m
        threshold: { value: 6.5, label: Spring high }
        width: 5
      - text: |
          **\${station}**, in \${units}. Spring tides follow the new and the full moon;
          neap tides the quarters.
        width: full
  - name: Stations
    panels:
      - rows: |
          station,country,mean range,highest
          Brest,France,4.9 m,7.3 m
          Plymouth,United Kingdom,3.7 m,5.9 m
          Bergen,Norway,1.0 m,1.7 m
          Lisbon,Portugal,2.4 m,3.9 m
        type: table
        title: Stations
        width: full
`;

const releases = `title: Releases
description: What each release of tide changed.
panels:
  - rows: |
      label,value
      0.1,4
      0.2,7
      0.3,5
    type: bars
    title: Changes by release
    width: half
  - text: |
      ## 0.3

      - Heights with one decimal.
      - The prediction model in the README.
    width: half
`;

/** Writes the dashboards into the folder beside the settings in `state`. */
export async function addDashboards(state, now) {
  const folder = join(state, "dashboards");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "tides.dashboard.yaml"), tides(now));
  await writeFile(join(folder, "releases.dashboard.yaml"), releases);
}

// ------------------------------------------------------------- the GitHub

/** The viewer, as gh signs in. */
const VIEWER = "ada-park";
const TIDE = "ada-park/tide";

/** A pull request as GitHub's search gives it (host/pull-inbox.ts's SEARCH). */
function searchNode({
  number,
  title,
  repository = TIDE,
  author = VIEWER,
  draft = false,
  updated,
  added,
  removed,
  head,
  base = "main",
  review = null,
  checks = null,
  conflicts = false,
  requested = [],
}) {
  return {
    url: `https://github.com/${repository}/pull/${number}`,
    number,
    title,
    isDraft: draft,
    createdAt: new Date(updated - 3 * DAY_MS).toISOString(),
    updatedAt: new Date(updated).toISOString(),
    additions: added,
    deletions: removed,
    headRefName: head,
    baseRefName: base,
    reviewDecision: review,
    mergeable: conflicts ? "CONFLICTING" : "MERGEABLE",
    author: { login: author },
    repository: { nameWithOwner: repository },
    commits: { nodes: [{ commit: { statusCheckRollup: checks ? { state: checks } : null } }] },
    reviewRequests: { nodes: requested.map((requestedReviewer) => ({ requestedReviewer })) },
  };
}
const DAY_MS = 24 * HOUR;

/** The fixtures: review requests, the viewer's own pull requests, and the
 * heads that `gh pr view` and `gh pr checkout` give, from the world's branches. */
function pulls(now, oid) {
  const me = { __typename: "User", login: VIEWER };
  const requests = [
    searchNode({
      number: 31,
      title: "Moon phase beside spring and neap tides",
      author: "mira-lund",
      updated: now - 2 * HOUR,
      added: 184,
      removed: 12,
      head: "moon-phase",
      review: "REVIEW_REQUIRED",
      checks: "SUCCESS",
      requested: [me],
    }),
    searchNode({
      number: 29,
      title: "Share a station's table as a link",
      author: "jon-kerr",
      updated: now - 5 * HOUR,
      added: 96,
      removed: 8,
      head: "share-link",
      review: "REVIEW_REQUIRED",
      checks: "PENDING",
      requested: [{ __typename: "Team", slug: "maintainers", organization: { login: "ada-park" } }],
    }),
    // Only "All of GitHub" lists it: no registered repository pushes there.
    searchNode({
      number: 7,
      title: "Add Bergen and Lisbon to the harbour list",
      repository: "ada-park/harbours",
      author: "jon-kerr",
      updated: now - 26 * HOUR,
      added: 22,
      removed: 0,
      head: "more-harbours",
      review: "REVIEW_REQUIRED",
      requested: [me],
    }),
  ];
  const authored = [
    searchNode({
      number: 27,
      title: "Show a week of tides in the CLI",
      updated: now - HOUR,
      added: 240,
      removed: 31,
      head: "week-view",
      review: "REVIEW_REQUIRED",
      checks: "FAILURE",
    }),
    searchNode({
      number: 24,
      title: "Forgiving station search",
      updated: now - 30 * MINUTE,
      added: 88,
      removed: 14,
      head: "station-search",
      review: "APPROVED",
      checks: "SUCCESS",
    }),
    searchNode({
      number: 25,
      title: "Rank stations by distance",
      updated: now - 40 * MINUTE,
      added: 52,
      removed: 9,
      head: "rank-distance",
      base: "station-search",
      review: "REVIEW_REQUIRED",
    }),
    searchNode({
      number: 22,
      title: "Daylight saving times",
      draft: true,
      updated: now - 20 * MINUTE,
      added: 41,
      removed: 6,
      head: "fix-dst",
    }),
  ];
  // What `gh pr view` gives: the heads that the world has, by link.
  const view = {};
  for (const entry of [...requests, ...authored]) {
    const head = oid(entry.headRefName);
    view[entry.url] = {
      number: entry.number,
      title: entry.title,
      url: entry.url,
      baseRefName: entry.baseRefName,
      baseRefOid: oid(entry.baseRefName) ?? "",
      headRefName: entry.headRefName,
      headRefOid: head ?? "",
      state: "OPEN",
      isDraft: entry.isDraft,
    };
  }
  return { viewer: VIEWER, requests, authored, view };
}

/** The world's gh: it answers from gh-fixtures.json beside it, checks a head
 * out from the world's own commits, and refuses the rest. It logs each call
 * as it ends, with `ok`: whether it answered. */
const fakeGh = `#!/usr/bin/env node
// The demo world's GitHub CLI. It never reaches GitHub.
const { appendFileSync, readFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");
const fixtures = JSON.parse(readFileSync(join(__dirname, "gh-fixtures.json"), "utf8"));
const args = process.argv.slice(2);
const log = (ok) =>
  appendFileSync(
    fixtures.log,
    JSON.stringify({ at: Date.now(), cwd: process.cwd(), args, ok }) + "\\n",
  );
const say = (text) => {
  log(true);
  process.stdout.write(text);
  process.exit(0);
};
const fail = (text) => {
  log(false);
  process.stderr.write("gh: " + text + "\\n");
  process.exit(1);
};
const [command, sub] = args;
if (command === "api" && sub === "graphql") {
  const q = args.find((arg) => arg.startsWith("q="))?.slice(2) ?? "";
  const nodes = q.includes("review-requested:@me")
    ? fixtures.requests
    : q.includes("author:@me")
      ? fixtures.authored
      : [];
  // repo: qualifiers keep their repositories' pull requests, as GitHub's search does.
  const repos = [...q.matchAll(/repo:(\\S+)/g)].map((match) => match[1].toLowerCase());
  const found = repos.length
    ? nodes.filter((node) => repos.includes(node.repository.nameWithOwner.toLowerCase()))
    : nodes;
  say(JSON.stringify({ data: { viewer: { login: fixtures.viewer }, search: { nodes: found } } }));
}
if (command === "auth" && sub === "status") say("github.com: signed in as " + fixtures.viewer + "\\n");
if (command === "pr" && (sub === "list" || sub === "checks")) say("[]");
if (command === "pr" && sub === "view") {
  const pull = fixtures.view[args[2]];
  if (!pull) fail("no pull request " + args[2] + " in the demo world");
  const fields = (args[args.indexOf("--json") + 1] || "").split(",");
  say(JSON.stringify(Object.fromEntries(fields.map((field) => [field, pull[field]]))));
}
if (command === "pr" && sub === "checkout") {
  const pull = Object.values(fixtures.view).find((entry) => String(entry.number) === args[2]);
  if (!pull || !pull.headRefOid) fail("the demo world has no head for #" + args[2]);
  const git = (...rest) => execFileSync("git", rest, { stdio: ["ignore", "ignore", "pipe"] });
  try {
    if (args.includes("--detach")) git("checkout", "--quiet", "--detach", pull.headRefOid);
    else git("checkout", "--quiet", "-B", pull.headRefName, pull.headRefOid);
  } catch (error) {
    fail(String(error.stderr || error.message).trim());
  }
  say("");
}
fail("the demo world's gh does not do " + args.slice(0, 2).join(" "));
`;

/**
 * Puts the world's gh in `bin`, which is first on the world's PATH, with its
 * fixtures; each call goes to `<root>/gh.log`. `oid(ref)` is a branch's
 * commit in the world's repository, or undefined. `env` goes into the host's:
 * a gh later on PATH finds no sign-in, in the world's empty gh folder or in a
 * token that the shell gave.
 */
export async function addGitHub({ root, bin, now, oid }) {
  const log = join(root, "gh.log");
  await writeFile(join(bin, "gh-fixtures.json"), JSON.stringify({ log, ...pulls(now, oid) }));
  await writeFile(join(bin, "gh"), fakeGh);
  await chmod(join(bin, "gh"), 0o755);
  const env = {
    GH_CONFIG_DIR: join(root, "gh-config"),
    GH_TOKEN: "",
    GITHUB_TOKEN: "",
    GH_ENTERPRISE_TOKEN: "",
    GITHUB_ENTERPRISE_TOKEN: "",
    GH_HOST: "",
  };
  return { log, env, remote: `https://github.com/${TIDE}.git` };
}
