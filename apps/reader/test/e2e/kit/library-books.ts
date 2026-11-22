import type { BrowserContext, Page } from "@playwright/test";
import { addNamedBooks } from "../helpers/library-books";
import signedOut from "./signed-out";

/**
 * agent-kit `--before`: signed out, with a Library of eight books that
 * differ at a glance, for shots and clips of the Library itself.
 */
export default async function libraryBooks(kit: {
  page: Page;
  context: BrowserContext;
}) {
  await signedOut(kit);
  await kit.page.goto("/");
  await addNamedBooks(kit.page);
  return {};
}
