// Generates the typed vendor client from the agreed contract.
// Output in src/generated/vendor is GENERATED: do not edit it by hand.
// Regenerate with `npm run generate` after changing the spec.
import { defineConfig } from "@hey-api/openapi-ts";

export default defineConfig({
  input: "../contracts/commission-quote.openapi.yaml",
  output: { path: "./src/generated/vendor" },
  plugins: [
    "@hey-api/typescript",
    { name: "zod" },
    { name: "@hey-api/sdk", validator: { request: true, response: true } },
    "@hey-api/client-fetch",
  ],
});
