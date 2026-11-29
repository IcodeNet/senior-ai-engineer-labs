import { z } from "zod";

/** The JSON the model must return. Zod checks this shape; it cannot check that the content is true. */
// TODO: an object, strict (no extra keys), with answer (trimmed, 1 to 1200 characters), citations (at most 5 strings
// matching /^S\d+$/) and abstained (boolean). Add a superRefine: an abstention cites nothing ("an abstention cites
// nothing") and an answer needs at least one citation ("an answer needs at least one citation"), both on path citations.
export const AnswerSchema = z.object({ answer: z.string(), citations: z.array(z.string()), abstained: z.boolean() });
export type ModelAnswer = z.infer<typeof AnswerSchema>;

/**
 * The same contract as a JSON Schema for Azure OpenAI structured outputs (response_format json_schema, strict). The
 * service makes the model follow the shape; the cross-field rules above still run in code.
 */
export const RESPONSE_FORMAT = {
  type: "json_schema",
  json_schema: {
    name: "northbank_answer",
    strict: true,
    schema: {
      type: "object",
      properties: {
        answer: { type: "string" },
        citations: { type: "array", items: { type: "string" } },
        abstained: { type: "boolean" },
      },
      required: ["answer", "citations", "abstained"],
      additionalProperties: false,
    },
  },
} as const;

export type Parsed = { ok: true; value: ModelAnswer } | { ok: false; errors: string[] };

/** Parse the model's raw text: JSON first, then the schema. Never throws on bad model output; reports it. */
export function parseModelAnswer(raw: string): Parsed {
  // TODO: JSON.parse (failure → { ok: false, errors: ["not valid JSON"] }), then AnswerSchema.safeParse; on failure map each issue
  // TODO: to "<path joined by .>: <message>" ("(root)" when the path is empty).
  throw new Error("Not implemented: parseModelAnswer");
}

/** Checks that need the prompt's evidence: every citation was offered, and every [Sx] in the text is listed. */
export function checkAgainstEvidence(answer: ModelAnswer, labels: string[]): string[] {
  // TODO: "cites <c>, which was not in the prompt" for citations not in labels, then "the text cites <l> but citations does not
  // TODO: list it" for each distinct [S<n>] in the text that citations lacks.
  throw new Error("Not implemented: checkAgainstEvidence");
}

/** Numbers as written, without thousands separators. */
export function numbersIn(text: string): string[] {
  // TODO: match \d+(?:[.,]\d+)*%? and remove thousands-separator commas.
  throw new Error("Not implemented: numbersIn");
}

/** A truth check zod cannot do: every number in the answer must appear in a source it cites. */
export function unsupportedNumbers(answer: ModelAnswer, evidence: Record<string, string>): string[] {
  // TODO: numbers in the answer text (with [S<n>] labels removed) that appear in none of the sources it cites.
  throw new Error("Not implemented: unsupportedNumbers");
}
