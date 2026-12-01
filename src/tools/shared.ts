import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { InputError, NotFoundError, UpstreamError } from '../lib/http.js';

/** Every tool only reads public data from external sources. */
export const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

export const datum = (beskrivning: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum ska anges som ÅÅÅÅ-MM-DD')
    .optional()
    .describe(beskrivning);

export const riksmote = z
  .string()
  .regex(/^\d{4}\s*[/\-–]?\s*(\d{2}|\d{4})$/, 'Riksmöte anges som t.ex. 2025/26')
  .optional()
  .describe('Riksmöte, t.ex. "2025/26". Ett riksmöte löper från september till september.');

export const parti = z
  .string()
  .max(10)
  .optional()
  .describe('Partibeteckning: S, M, SD, C, V, KD, L eller MP.');

export function result(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }] };
}

export function failure(error: unknown): CallToolResult {
  let message: string;
  if (error instanceof NotFoundError || error instanceof InputError) {
    message = error.message;
  } else if (error instanceof UpstreamError) {
    message = `${error.message} (${error.url}). Felet kommer från datakällan – ändra parametrarna eller försök igen om en stund.`;
  } else {
    message = `Oväntat fel: ${error instanceof Error ? error.message : String(error)}`;
  }
  return { isError: true, content: [{ type: 'text', text: message }] };
}

/** Run a tool body and turn its return value or thrown error into a tool result the model can act on. */
export async function run(body: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return result(await body());
  } catch (error) {
    return failure(error);
  }
}
