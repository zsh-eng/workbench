import { expect, it } from "vite-plus/test";
import { defineSyncRegistry } from "@zsh-eng/local-sync";
import { registry } from "@zsh-eng/local-sync/workbench";

const library = registry.get("@reader/library");

it("rejects conflicting owners, duplicate names and ambiguous URL segments", () => {
  expect(() => defineSyncRegistry([library, { ...library, name: "@other/library" }])).toThrow(
    /@reader\/library.*@other\/library/,
  );
  expect(() => defineSyncRegistry([library, { ...library, namespace: "other" }])).toThrow(
    /Duplicate/,
  );
  for (const namespace of ["a/b", "a|b", "..", "A", ""]) {
    expect(() => defineSyncRegistry([{ ...library, namespace }])).toThrow(/Invalid/);
  }
});

it("only binds requested schemas and files and checks runtime manifests", () => {
  const binding = registry.bind("@reader/library", { schemas: { notes: 1 } });
  expect(binding).toEqual({
    namespace: "reader",
    files: false,
    schemas: { notes: 1 },
  });
  expect(registry.bind("@reader/library").schemas).toEqual({});
  // @ts-expect-error Unregistered app
  expect(() => registry.bind("@missing/library")).toThrow(/Unknown/);
  expect(() =>
    // @ts-expect-error Mismatched version
    registry.bind("@reader/library", { schemas: { notes: 2 } }),
  ).toThrow(/notes@2/);
  expect(() =>
    // @ts-expect-error This table belongs to another app
    registry.bind("@reader/library", { schemas: { operations: 1 } }),
  ).toThrow(/operations/);
  // @ts-expect-error Records-only namespace
  expect(() => registry.bind("@arctic/reading", { files: true })).toThrow(/no files/);
});
