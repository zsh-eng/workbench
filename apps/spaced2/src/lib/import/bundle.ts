import { z } from "zod/mini";

export const SPACED_BUNDLE_VERSION = "spaced-bundle-v1" as const;

const nonempty = z.string().check(z.minLength(1));
const lineNumber = z.int().check(z.positive());

const bundleWarningSchema = z.object({
  code: nonempty,
  message: nonempty,
  file: nonempty,
  line: lineNumber,
});

export const bundleAssetSchema = z.object({
  placeholder: z.string().check(z.startsWith("asset://")),
  file: z.string().check(z.startsWith("assets/")),
  alt: z.optional(z.string()),
});

const bundleCardSourceSchema = z.object({
  file: nonempty,
  lineStart: lineNumber,
  lineEnd: lineNumber,
});

const bundleCardOriginSchema = z.object({
  noteId: z.string(),
  noteType: z.enum(["basic", "reverse", "cloze"]),
  variantKey: z.string(),
});

export const bundleCardSchema = z.object({
  front: nonempty,
  back: nonempty,
  assets: z.array(bundleAssetSchema),
  source: bundleCardSourceSchema,
  origin: z.optional(bundleCardOriginSchema),
});

const bundleSourceSchema = z.object({
  type: z.literal("obsidian"),
  vaultRoot: nonempty,
  inputs: z.array(nonempty).check(z.minLength(1)),
});

export const bundleManifestSchema = z.object({
  version: z.literal(SPACED_BUNDLE_VERSION),
  generatedAt: z.iso.datetime(),
  source: bundleSourceSchema,
  cards: z.array(bundleCardSchema),
  warnings: z._default(z.array(bundleWarningSchema), []),
});

export type BundleWarning = z.infer<typeof bundleWarningSchema>;
export type BundleAsset = z.infer<typeof bundleAssetSchema>;
export type BundleCard = z.infer<typeof bundleCardSchema>;
export type BundleManifest = z.infer<typeof bundleManifestSchema>;
