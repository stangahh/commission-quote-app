import { createQuoteHandler } from "@/server/quote-handler";
import { requestQuote } from "@/server/vendor-client";

// POST handlers are never cached, so this stays dynamic under cacheComponents
// (and `export const dynamic` isn't allowed with cacheComponents in Next 16).
export const POST = createQuoteHandler({ requestQuote: (input) => requestQuote(input) });
