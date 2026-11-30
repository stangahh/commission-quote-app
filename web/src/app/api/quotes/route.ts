import { demoScenariosEnabled } from "@/server/config";
import { createQuoteHandler } from "@/server/quote-handler";
import { requestQuote } from "@/server/vendor-client";

export const POST = createQuoteHandler({
  requestQuote: (input, options) => requestQuote(input, {}, options),
  scenariosEnabled: () => demoScenariosEnabled(),
});
