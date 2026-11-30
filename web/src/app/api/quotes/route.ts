import { createQuoteHandler } from "@/server/quote-handler";
import { requestQuote } from "@/server/vendor-client";

export const POST = createQuoteHandler({ requestQuote: (input) => requestQuote(input) });
