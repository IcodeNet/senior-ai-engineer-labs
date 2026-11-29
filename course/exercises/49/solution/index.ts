import { z } from "zod";

/** The JSON the model must return. Zod checks this shape; it cannot check that the content is true. */
export const AnswerSchema = z
  .object({
    answer: z.string().trim().min(1).max(1200),
    citations: z.array(z.string().regex(/^S\d+$/)).max(5),
    abstained: z.boolean(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.abstained && value.citations.length > 0) ctx.addIssue({ code: "custom", message: "an abstention cites nothing", path: ["citations"] });
    if (!value.abstained && value.citations.length === 0) ctx.addIssue({ code: "custom", message: "an answer needs at least one citation", path: ["citations"] });
  });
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
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, errors: ["not valid JSON"] };
  }
  const result = AnswerSchema.safeParse(json);
  if (result.success) return { ok: true, value: result.data };
  return { ok: false, errors: result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
}

/** Checks that need the prompt's evidence: every citation was offered, and every [Sx] in the text is listed. */
export function checkAgainstEvidence(answer: ModelAnswer, labels: string[]): string[] {
  const offered = new Set(labels);
  const problems = answer.citations.filter((c) => !offered.has(c)).map((c) => `cites ${c}, which was not in the prompt`);
  const inText = [...new Set([...answer.answer.matchAll(/\[(S\d+)\]/g)].map((m) => m[1]))];
  for (const label of inText) if (!answer.citations.includes(label)) problems.push(`the text cites ${label} but citations does not list it`);
  return problems;
}

/** Numbers as written, without thousands separators. */
export function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d+(?:[.,]\d+)*%?/g)].map((m) => m[0].replace(/,(?=\d{3}\b)/g, ""));
}

/** A truth check zod cannot do: every number in the answer must appear in a source it cites. */
export function unsupportedNumbers(answer: ModelAnswer, evidence: Record<string, string>): string[] {
  const cited = new Set(answer.citations.flatMap((c) => numbersIn(evidence[c] ?? "")));
  return numbersIn(answer.answer.replace(/\[S\d+\]/g, "")).filter((n) => !cited.has(n));
}
