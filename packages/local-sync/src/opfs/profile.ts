import { ReplicaError } from "./errors.js";
import type { Directory } from "./snapshot.js";
import { Log, type Disk, type Mutation } from "./log.js";
import { execute, type Command, type Results } from "./replica.js";

export interface Profile {
  app: string;
  origin: string;
  owner: { kind: "guest" | "account"; id: string };
}
export interface Lease {
  profile: Profile;
  generation: number;
}
export interface Stream extends Lease {
  namespace: string;
  epoch: string;
}
export type Request =
  | { op: "generation"; profile: Profile }
  | {
      op: "open";
      profile: Profile;
      namespace: string;
      epoch: string;
      expected?: number;
    }
  | { op: "activate"; profile: Profile; expected: number }
  | { op: "join"; profile: Profile }
  | { op: "compact"; stream: Stream }
  | { op: "run"; stream: Stream; command: Command };

export type Reply<T extends Request> = T extends { op: "run" }
  ? Results[T["command"]["op"]]
  : T extends { op: "compact" }
    ? {
        before: number;
        after: number;
        indexBytes: number;
        reclaimed: boolean;
        tailFrames: number;
      }
    : T extends { op: "generation" }
      ? number
      : Lease;

export function group(profile: Profile) {
  if (
    !profile.app ||
    !profile.owner.id ||
    !["account", "guest"].includes(profile.owner.kind) ||
    new URL(profile.origin).origin !== profile.origin ||
    !/^https?:/.test(profile.origin)
  )
    throw new Error("Invalid profile");
  return JSON.stringify(["local-sync-1", profile.app, profile.origin]);
}
function owner(profile: Profile) {
  return JSON.stringify([profile.owner.kind, profile.owner.id]);
}
export function streamKey(stream: Stream) {
  if (!stream.epoch || !/^[a-z][a-z0-9-]*$/.test(stream.namespace))
    throw new Error("Invalid stream");
  return JSON.stringify([
    group(stream.profile),
    owner(stream.profile),
    stream.namespace,
    stream.epoch,
  ]);
}

export interface Files {
  exclusive<T>(name: string, task: () => Promise<T>): Promise<T>;
  withFile<T>(
    name: string,
    task: (log: Log, disk: Disk) => T | Promise<T>,
    reset?: boolean | "staged",
    slot?: number,
  ): Promise<T>;
}

interface Manifest {
  slot: number;
  minimum: number;
  directory?: Directory;
}
function file(key: string, slot: number) {
  return slot % 2 ? key + ".alternate" : key;
}

/** A profile lock covers the control log and both data slots. A missed
 * broadcast cannot authorize a stale tab. Slot numbers never repeat even
 * when a physical filename is reused. */
export function dispatch<T extends Request>(
  files: Files,
  request: T,
  createId: () => string,
): Promise<Reply<T>>;
export function dispatch(
  files: Files,
  request: Request,
  createId: () => string,
) {
  const profile =
    "stream" in request ? request.stream.profile : request.profile;
  const name = group(profile);
  const key = "stream" in request ? streamKey(request.stream) : "";
  const control = () =>
    files.withFile(name, (log, disk) => {
      log.refresh(disk);
      let generation = Number(log.get("profile", "generation") ?? 0);
      const changes: Mutation[] = [];
      if (
        request.op === "activate" ||
        (request.op === "open" && request.expected !== undefined)
      ) {
        if (request.expected !== generation)
          throw new ReplicaError("profile_changed", "Profile changed");
        changes.push(
          ["profile", "owner", owner(profile)],
          ["profile", "generation", String(++generation)],
        );
      } else if (
        request.op !== "generation" &&
        (log.get("profile", "owner") !== owner(profile) ||
          ("stream" in request && generation !== request.stream.generation))
      ) {
        throw new ReplicaError("profile_changed", "Profile changed");
      }
      if (request.op === "open") {
        const { namespace, epoch } = request;
        streamKey({ profile, generation, namespace, epoch });
        const channel = JSON.stringify([owner(profile), namespace]);
        const known = log.get("epochs", channel);
        if (known !== undefined && known !== epoch)
          throw new ReplicaError(
            "epoch_changed",
            "Stream epoch changed. Recover the existing replica before switching.",
          );
        if (known === undefined) changes.push(["epochs", channel, epoch]);
      }
      if (changes.length) log.commit(disk, changes);
      const manifest: Manifest = JSON.parse(
        log.get("streams", key) ?? '{"slot":0,"minimum":0}',
      );
      return { generation, manifest };
    });
  if (request.op === "compact") {
    return files.exclusive("compact:" + key, () =>
      compact(files, name, key, async () => (await control()).manifest),
    );
  }
  return files.exclusive(name, async () => {
    const { generation, manifest } = await control();
    if (request.op === "generation") return generation;
    if (!("stream" in request)) return { generation, profile };
    const { slot, minimum } = manifest;
    const current = file(key, slot);
    let initialBytes = 0;
    const result = await files.withFile(
      current,
      (log, disk) => {
        if (disk.getSize() < minimum)
          throw new ReplicaError("corrupt", "Missing snapshot");
        if (manifest.directory) log.mount(disk, manifest.directory);
        log.refresh(disk);
        if (
          log.bytes < minimum ||
          Number(log.get("meta", "slot") ?? 0) !== slot
        )
          throw new ReplicaError("corrupt", "Incomplete snapshot");
        const value = execute(
          log,
          disk,
          profile.owner.kind === "guest",
          createId,
          request.command,
        );
        initialBytes = log.bytes;
        return value;
      },
      false,
      slot,
    );
    // A missing original log after a worker restart must not silently
    // become a different device with an empty outbox.
    if (!minimum)
      await publish(files, name, key, { slot, minimum: initialBytes });
    return result;
  });
}

async function publish(
  files: Files,
  name: string,
  key: string,
  manifest: Manifest,
) {
  await files.withFile(name, (log, disk) => {
    log.refresh(disk);
    log.commit(disk, [["streams", key, JSON.stringify(manifest)]]);
  });
}

// A maintenance lock reserves the spare slot. Only an input slice or the
// final publication takes the foreground lock. Never await the maintenance
// lock from inside a foreground operation.
async function compact(
  files: Files,
  name: string,
  key: string,
  manifest: () => Promise<Manifest>,
) {
  const {
    slot,
    directory: base,
    minimum,
  } = await files.exclusive(name, manifest);
  const next = slot + 1;
  const current = file(key, slot);
  const staging = file(key, next);
  const source = new Log(JSON.stringify([current, slot]));
  const budget = 256 * 1024;
  const guarded = <T>(fn: () => Promise<T>) =>
    files.exclusive(name, async () => {
      if ((await manifest()).slot !== slot)
        throw new ReplicaError("profile_changed", "Stream changed");
      return fn();
    });
  const read = <T>(fn: (input: Disk) => T) =>
    guarded(() => files.withFile(current, (_, disk) => fn(disk), false, slot));

  // The source is independent of the worker cache. It never consumes
  // another tab's appends until the sorted base has been flushed.
  let end: number | undefined;
  let complete = false;
  while (!complete) {
    complete = await read((input) => {
      end ??= input.getSize();
      if (end < minimum) throw new ReplicaError("corrupt", "Missing snapshot");
      if (base) source.mount(input, base);
      return source.replay(input, end, budget);
    });
  }
  if (
    source.bytes < minimum ||
    Number(source.get("meta", "slot") ?? 0) !== slot
  )
    throw new ReplicaError("corrupt", "Incomplete snapshot");

  let chunks = 0;
  const { target, directory } = await files.withFile(
    staging,
    async (target, output) => {
      const directory = await source.copyInto(target, output, async (fn) => {
        if (base) return read(fn);
        // A log-only build needs no input handle. Yield periodically to
        // recheck the lease, then do CPU work outside the foreground lock.
        if (chunks++ % 8 === 0) await guarded(async () => {});
        return fn();
      });
      target.commit(output, [
        ["meta", "slot", String(next)],
        ["meta", "rowCount", String(source.rowCount())],
      ]);
      return { target, directory };
    },
    true,
    next,
  );

  // Only complete source transactions are copied. Their metadata (outbox,
  // accounting, clock, cursor) travels with the rows. A sustained faster
  // writer must not keep maintenance alive indefinitely.
  let tailFrames = 0;
  for (let pass = 0; pass < 64; pass++) {
    const published = await guarded(async () => {
      const changes: Mutation[][] = [];
      const done = await files.withFile(
        current,
        (_, disk) => source.replay(disk, disk.getSize(), budget, changes),
        false,
        slot,
      );
      if (changes.length) {
        await files.withFile(
          staging,
          (_, disk) => {
            // Staging is invisible. One flush per slice preserves the
            // effect of every transaction in the original order.
            target.commit(disk, changes.flat());
          },
          "staged",
          next,
        );
        tailFrames += changes.length;
      }
      if (!done) return false;
      // The target is closed before any peer can open it. A crash during
      // this commit leaves either the complete old or complete new state.
      await publish(files, name, key, {
        slot: next,
        minimum: target.bytes,
        directory,
      });
      return true;
    });
    if (!published) continue;
    // The maintenance lock prevents a second compactor reusing this file.
    const reclaimed = await files
      .withFile(
        current,
        (_, disk) => {
          disk.flush();
          return true;
        },
        true,
        slot,
      )
      .catch(() => false);
    return {
      before: source.bytes,
      after: target.bytes,
      indexBytes: directory.size,
      reclaimed,
      tailFrames,
    };
  }
  throw new ReplicaError("busy", "Compaction could not catch up");
}
