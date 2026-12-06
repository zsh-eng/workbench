// The demo world's pages: dashboards in the folder beside the world's
// settings, so the Dashboards page has something to open. Their panels read
// rows written in the file, so no chart reaches Grafana or the network.
import { mkdir, writeFile } from "node:fs/promises";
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
