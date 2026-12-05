import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../src", import.meta.url));

/** `@/…` is `src/…`, as in tsconfig.json's `paths`. */
export const alias = { "@": src };

/** The same alias for StyleX, which resolves `*.stylex.ts` imports itself to
 * name the variables that a file defines. */
export const stylexAliases = { "@/*": [`${src}/*`] };
