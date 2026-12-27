import { defineWranglerConfig } from "wrangler/experimental-config";

// Keep the existing Worker bundler. Tests and dev use wrangler.jsonc.
export default defineWranglerConfig({ types: { generate: false } });
