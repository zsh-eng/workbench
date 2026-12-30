import { examples } from "./sample";

// Keep the four Coast notes from the original Fieldwork library. Build only
// the selected page's fictional drafts when its history opens.
const [silence, recordings, jetty, weather] = examples;
export const historyExamples = [
  { path: weather[0], edits: 0, drafts: () => [] },
  { path: jetty[0], edits: 3, drafts: jettyDrafts },
  { path: silence[0], edits: 11, drafts: openingDrafts },
  { path: recordings[0], edits: 63, drafts: recordingDrafts },
] as const;

function draft(...paragraphs: string[]) {
  return paragraphs.join("\n\n") + "\n";
}

function jettyDrafts(final: string) {
  const [title, details, dusk, heading, list] = final.trimEnd().split("\n\n");
  return [
    draft("# End of the jetty", "The handrail comes loose two boards before the steps."),
    draft(title, details, "- [ ] Come back when the tide goes out"),
    draft(title, details, dusk, heading, list.split("\n")[0]),
  ];
}

function openingDrafts(final: string) {
  const [title, lead, drawing, heading, reef, clicks, quote, take, next, tasks] = final
    .trimEnd()
    .split("\n\n");
  const field = "# Pool 3, falling tide";
  const listen = "03:14 — A click at the left edge of the pool. Then another, closer to the sea.";
  const question = "Can you tell how far a sound has travelled with your eyes shut?";
  const rough = "I came here to record silence. Back in the room I could hear the fridge running.";
  const plan = "- [ ] Mark the waterline on the sketch\n- [ ] Bring a second microphone";
  return [
    draft(field, listen),
    draft(field, listen, question),
    draft(field, reef, listen, question),
    draft(title, rough, reef, listen, question),
    draft(title, lead, heading, reef, listen, question),
    draft(title, lead, heading, reef, clicks, question),
    draft(title, lead, heading, reef, clicks, quote),
    draft(title, lead, heading, reef, clicks, quote, take),
    draft(title, lead, heading, reef, clicks, quote, take, next, plan),
    draft(title, lead, drawing, heading, reef, clicks, quote, take, next, plan),
    draft(
      title,
      lead,
      drawing,
      heading,
      reef,
      clicks,
      quote,
      take,
      next,
      tasks.replace("[x]", "[ ]"),
    ),
  ];
}

function recordingDrafts(final: string) {
  const [title, lead, table, heading, notes, equipment, link, signal, diagram] = final
    .trimEnd()
    .split("\n\n");
  const [north, jetty] = notes.split("\n");
  const [columns, rule, first, second] = table.split("\n");
  const one = [columns, rule, first].join("\n");
  const two = [one, second].join("\n");
  const drafts: string[] = [];
  function save(...blocks: string[]) {
    drafts.push(draft(...blocks));
  }

  // The listener jots down cues while a tape plays, then cuts the transcript
  // back to a few useful lines. These times are offsets within the recording.
  function transcribe(before: string[], section: string, cues: string[]) {
    save(...before, section);
    const lines: string[] = [];
    for (const cue of cues) {
      lines.push("- " + cue);
      save(...before, section, lines.join("\n"));
    }
  }

  const rough = "I heard the boat before I saw it. How long before?";
  const places = "1. North cove\n2. Old jetty\n3. Tidal pool";
  save("# Three tapes", rough);
  save("# Three tapes", rough, places);
  save(title, rough, places);

  const cove = "## North cove";
  transcribe([title, rough], cove, [
    "00:00 I say the date twice.",
    "00:09 The cable runs through my fingers.",
    "00:24 One hard knock, right under the boat.",
    "00:31 Two softer knocks out by the point.",
    "01:10 Someone turns a page.",
    "02:06 A long stretch of water against the hull.",
    "04:52 I can hear my own watch.",
    "05:28 A low hum starts here.",
    "06:28 I call out the name on the bow.",
    "08:40 The plug comes loose.",
  ]);
  const knocks = "Three knocks in seven seconds. The first one made me jump.";
  save(title, rough, cove, knocks);
  save(title, rough, cove, knocks, "> Keep the bit just before the page turns.");
  save(title, rough, one, heading, knocks);
  save(title, rough, one, heading, north);

  const pier = "## Old jetty";
  transcribe([title, rough, one, heading, north], pier, [
    "00:00 Wind in the left ear.",
    "00:12 The buckle on my bag taps the rail.",
    "00:40 A cart rolls onto the boards.",
    "00:57 The wheels catch in each gap.",
    "01:13 A man asks me what I’ve lost.",
    "01:21 I tell him I’m listening.",
    "02:03 He walks to the end in fourteen steps.",
    "02:36 Someone whistles from the beach.",
    "03:14 The same steps coming back.",
    "04:12 A gust takes my hat.",
  ]);
  const steps = "Through the headphones I could count his steps all the way to the end.";
  save(title, rough, one, heading, north, pier, steps);
  save(title, rough, one, heading, north, pier, steps, "The boards sound hollow under his heels.");
  const pair = [north, jetty].join("\n");
  save(title, rough, two, heading, north, steps);
  save(title, rough, two, heading, pair);

  const tide = "## Tidal pool";
  transcribe([title, rough, two, heading, pair], tide, [
    "00:00 My feet on the shingle.",
    "01:32 Still walking. I’d forgotten how far back I went.",
    "02:55 Last footstep.",
    "03:14 A click by the west lip of the pool.",
    "03:18 Another, much closer to the cable.",
    "03:24 A whole run of clicks towards the east.",
    "04:01 Water spills over the edge.",
    "06:42 A gull drops a shell.",
    "09:17 I pick up the empty shell.",
    "12:05 The water is below the pencil mark.",
  ]);
  const clicks = "Start at 03:14. At half speed I can follow the clicks across the pool.";
  save(title, rough, two, heading, pair, tide, clicks);
  save(title, rough, two, heading, pair, tide, clicks, "**West to east.** Check the sketch.");
  save(title, rough, table, heading, pair, clicks);
  save(title, rough, table, heading, notes);

  const timing = "> 05:28 — Engine audible\n> 06:28 — Name on the bow visible";
  save(title, rough, table, heading, notes, timing);
  save(title, "A minute. I checked twice.", timing, table, heading, notes);
  const page = [title, lead, table, heading, notes];
  save(...page);
  const cable = "- [ ] Pack the long cable";
  save(...page, cable);
  save(...page, cable + "\n- [ ] Find some shade for the recorder");
  save(...page, equipment);
  save(...page, equipment, "I used the third take in [[The shape of silence]].");
  const log = [...page, equipment, link];
  save(...log);
  save(...log, "I drew the wiring on the back of the ferry ticket.");
  save(...log, signal, "Microphone → Recorder");
  save(...log, signal, "Hydrophone → Preamp → Recorder");
  save(...log, signal, "Hydrophone → Preamp → Recorder → Headphones");
  save(...log, signal, diagram);
  save(...log, signal, diagram, "What if we put a second microphone on the east side?");
  save(
    ...log,
    signal,
    diagram,
    "Measure the distance between the microphones, then compare the two clicks.",
  );
  return drafts;
}
