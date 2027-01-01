export interface NamespaceDefinition {
  readonly name: `@${string}/${string}`;
  readonly namespace: string;
  readonly files: boolean;
  readonly schemas: Readonly<Record<string, number>>;
}

/** Resolve stable wire IDs independently of the local names used by tools. */
export function defineSyncRegistry<const T extends readonly NamespaceDefinition[]>(definitions: T) {
  type Entry = T[number];
  type Named<N> = Extract<Entry, { name: N }>;
  const names = new Map<string, Entry>();
  const owners = new Map<string, string>();
  for (const entry of definitions) {
    const { name, namespace, schemas } = entry;
    if (!/^@[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(name) || !/^[a-z][a-z0-9-]*$/.test(namespace))
      throw Error(`Invalid sync namespace: ${name} (${namespace})`);
    if (names.has(name)) throw Error(`Duplicate sync name: ${name}`);
    if (owners.has(namespace))
      throw Error(`${namespace} belongs to ${owners.get(namespace)}, also claimed by ${name}`);
    for (const [key, version] of Object.entries(schemas))
      if (!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(key) || !Number.isSafeInteger(version) || version < 1)
        throw Error(`Invalid sync schema: ${name}/${key}@${version}`);
    names.set(name, Object.freeze({ ...entry, schemas: Object.freeze({ ...schemas }) }));
    owners.set(namespace, name);
  }

  function get<N extends Entry["name"]>(name: N): Named<N> {
    const entry = names.get(name);
    if (!entry) throw Error(`Unknown sync namespace: ${name}`);
    return entry as Named<N>;
  }

  // A mirror can copy opaque records. A tool that interprets records must
  // pin the versions it understands. New schemas and files stay opt-in.
  function bind<N extends Entry["name"], const S extends Partial<Named<N>["schemas"]> = {}>(
    name: N,
    options: { schemas?: S; files?: Named<N>["files"] } = {},
  ) {
    const entry = get(name);
    if (options.files && !entry.files) throw Error(`${name} has no files`);
    for (const [key, version] of Object.entries(options.schemas ?? {})) {
      if (!Object.hasOwn(entry.schemas, key) || entry.schemas[key] !== version)
        throw Error(`Unsupported sync schema: ${name}/${key}@${version}`);
    }
    return Object.freeze({
      namespace: entry.namespace as Named<N>["namespace"],
      files: options.files ?? false,
      schemas: Object.freeze({ ...options.schemas }) as Readonly<S>,
    });
  }
  return { entries: Object.freeze([...names.values()]), get, bind };
}
