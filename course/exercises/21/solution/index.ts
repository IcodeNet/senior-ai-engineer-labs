import { type IndexDefinition } from "./northbank.ts";
import { DATA_SOURCE, PULL_INDEX, type Indexer } from "./pipeline.ts";

export const SKILLSET = "northbank-enrichment";
export const ENRICH_INDEXER = "northbank-enrich-indexer";
export const LANGUAGE_SKILL = "#Microsoft.Skills.Text.LanguageDetectionSkill";
export const KEY_PHRASE_SKILL = "#Microsoft.Skills.Text.KeyPhraseExtractionSkill";

export interface SkillInput {
  name: string;
  source: string;
}
export interface SkillOutput {
  name: string;
  targetName?: string;
}
export interface Skill {
  "@odata.type": string;
  name: string;
  context: string;
  inputs: SkillInput[];
  outputs: SkillOutput[];
  [parameter: string]: unknown;
}
export interface Skillset {
  name: string;
  description?: string;
  skills: Skill[];
}
export type EnrichmentTree = { document: Record<string, unknown> };
/** An offline stand-in for a built-in skill: named inputs in, named outputs out. */
export type SkillImplementation = (inputs: Record<string, unknown>, skill: Skill) => Record<string, unknown>;

/** Language detection, then key phrases in the detected language, both over each chunk. */
export function northbankSkillset(): Skillset {
  return {
    name: SKILLSET,
    description: "Detect the language of each Northbank chunk and extract its key phrases.",
    skills: [
      {
        "@odata.type": LANGUAGE_SKILL,
        name: "detect-language",
        context: "/document",
        inputs: [{ name: "text", source: "/document/chunk" }],
        outputs: [{ name: "languageCode", targetName: "language" }],
      },
      {
        "@odata.type": KEY_PHRASE_SKILL,
        name: "key-phrases",
        context: "/document",
        defaultLanguageCode: "en",
        maxKeyPhraseCount: 10,
        inputs: [
          { name: "text", source: "/document/chunk" },
          { name: "languageCode", source: "/document/language" },
        ],
        outputs: [{ name: "keyPhrases", targetName: "keyPhrases" }],
      },
    ],
  };
}

/** Where a skill output lands in the enrichment tree: the skill's context plus the target name (or the output name). */
export function outputPath(skill: Skill, output: SkillOutput): string {
  return `${skill.context}/${output.targetName ?? output.name}`;
}

const covers = (available: string, path: string) => path === available || path.startsWith(`${available}/`);

/**
 * The order skills can run in. The service orders skills by their inputs and outputs, not by their position in the
 * array, so a skill runs once every path it reads exists. Unknown inputs, duplicate outputs and cycles are errors.
 */
export function executionOrder(skillset: Skillset, sourceFields: string[]): string[] {
  const producers = new Map<string, string>();
  for (const skill of skillset.skills)
    for (const output of skill.outputs) {
      const path = outputPath(skill, output);
      const other = producers.get(path);
      if (other) throw new Error(`${path} is produced by both ${other} and ${skill.name}`);
      producers.set(path, skill.name);
    }
  const available = new Set(sourceFields.map((f) => `/document/${f}`));
  const isAvailable = (path: string) => [...available].some((a) => covers(a, path));
  for (const skill of skillset.skills)
    for (const input of skill.inputs)
      if (!isAvailable(input.source) && ![...producers.keys()].some((p) => covers(p, input.source)))
        throw new Error(`skill ${skill.name} input ${input.name} reads ${input.source}, which nothing produces`);
  const order: string[] = [];
  let pending = [...skillset.skills];
  while (pending.length) {
    const ready = pending.filter((s) => s.inputs.every((i) => isAvailable(i.source)));
    if (!ready.length) throw new Error(`skills ${pending.map((s) => s.name).join(", ")} depend on each other`);
    for (const skill of ready) {
      order.push(skill.name);
      for (const output of skill.outputs) available.add(outputPath(skill, output));
    }
    pending = pending.filter((s) => !ready.includes(s));
  }
  return order;
}

export function getPath(tree: EnrichmentTree, path: string): unknown {
  const parts = path.split("/").filter(Boolean);
  let node: unknown = tree;
  for (const part of parts) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

function setPath(tree: EnrichmentTree, path: string, value: unknown): void {
  const parts = path.split("/").filter(Boolean);
  let node = tree as unknown as Record<string, unknown>;
  for (const part of parts.slice(0, -1)) node = (node[part] ??= {}) as Record<string, unknown>;
  node[parts.at(-1)!] = value;
}

/** Run a skillset over one source document, offline, with stand-in implementations. Only the /document context is modelled. */
export function enrich(source: Record<string, unknown>, skillset: Skillset, implementations: Record<string, SkillImplementation>): EnrichmentTree {
  const tree: EnrichmentTree = { document: structuredClone(source) };
  const byName = new Map(skillset.skills.map((s) => [s.name, s]));
  for (const name of executionOrder(skillset, Object.keys(source))) {
    const skill = byName.get(name)!;
    if (skill.context !== "/document") throw new Error(`skill ${name}: this model supports only the /document context`);
    const implementation = implementations[skill["@odata.type"]];
    if (!implementation) throw new Error(`no implementation for ${skill["@odata.type"]}`);
    const inputs = Object.fromEntries(skill.inputs.map((i) => [i.name, getPath(tree, i.source)]));
    const outputs = implementation(inputs, skill);
    for (const output of skill.outputs) setPath(tree, outputPath(skill, output), outputs[output.name]);
  }
  return tree;
}

/** Output field mappings: enrichment nodes to top-level index fields. A missing node is a warning; an unknown field is an error. */
export function applyOutputFieldMappings(
  tree: EnrichmentTree,
  mappings: { sourceFieldName: string; targetFieldName: string }[],
  index: IndexDefinition,
): { fields: Record<string, unknown>; warnings: string[] } {
  const fields: Record<string, unknown> = {};
  const warnings: string[] = [];
  for (const mapping of mappings) {
    if (!mapping.sourceFieldName.startsWith("/document")) throw new Error(`output field mapping source must start with /document: ${mapping.sourceFieldName}`);
    if (!index.fields.some((f) => f.name === mapping.targetFieldName)) throw new Error(`index ${index.name} has no field ${mapping.targetFieldName}`);
    const value = getPath(tree, mapping.sourceFieldName);
    if (value === undefined) warnings.push(`${mapping.sourceFieldName} does not exist in the enrichment tree`);
    else fields[mapping.targetFieldName] = value;
  }
  return { fields, warnings };
}

/** A second indexer over the same blobs that runs the skillset and maps its outputs into the pull index. */
export function enrichIndexerDefinition(): Indexer {
  return {
    name: ENRICH_INDEXER,
    dataSourceName: DATA_SOURCE,
    targetIndexName: PULL_INDEX,
    skillsetName: SKILLSET,
    parameters: { configuration: { parsingMode: "jsonArray", indexedFileNameExtensions: ".json" } },
    fieldMappings: [],
    outputFieldMappings: [
      { sourceFieldName: "/document/language", targetFieldName: "language" },
      { sourceFieldName: "/document/keyPhrases", targetFieldName: "keyPhrases" },
    ],
  };
}

/* ── PDFs: OCR or Document Layout before merge and split, chunks projected into index fields ── */

export const OCR_SKILL = "#Microsoft.Skills.Vision.OcrSkill";
export const MERGE_SKILL = "#Microsoft.Skills.Text.MergeSkill";
export const SPLIT_SKILL = "#Microsoft.Skills.Text.SplitSkill";
export const LAYOUT_SKILL = "#Microsoft.Skills.Util.DocumentIntelligenceLayoutSkill";
export const WEB_API_SKILL = "#Microsoft.Skills.Custom.WebApiSkill";
export const CHUNK_INDEX = "northbank-pdf-chunks-v1";

/** One-to-many output: each chunk becomes a search document, keyed back to its parent PDF. */
export interface IndexProjections {
  selectors: { targetIndexName: string; parentKeyFieldName: string; sourceContext: string; mappings: { name: string; source: string }[] }[];
  parameters: { projectionMode: "skipIndexingParentDocuments" | "includeIndexingParentDocuments" };
}
export type PdfSkillset = Skillset & { indexProjections: IndexProjections };
export type PdfMode = "ocr" | "layout";

/**
 * Indexer configuration for PDFs in Blob storage. OCR needs images: imageAction creates /document/normalized_images.
 * Document Layout reads the file itself: allowSkillsetToReadFileData creates /document/file_data.
 */
export function pdfIndexerConfiguration(mode: PdfMode): Record<string, string | boolean> {
  const base = { dataToExtract: "contentAndMetadata", parsingMode: "default" };
  return mode === "ocr" ? { ...base, imageAction: "generateNormalizedImages" } : { ...base, allowSkillsetToReadFileData: true };
}

/** The paths document cracking creates for this configuration, as source fields for executionOrder. */
export function crackedFields(configuration: Record<string, string | boolean>): string[] {
  const fields = ["content", "metadata_storage_name", "metadata_storage_path"];
  if (configuration.imageAction && configuration.imageAction !== "none") fields.push("normalized_images");
  if (configuration.allowSkillsetToReadFileData === true) fields.push("file_data");
  return fields;
}

const split = (context: string, source: string): Skill => ({
  "@odata.type": SPLIT_SKILL,
  name: "split-pages",
  context,
  textSplitMode: "pages",
  maximumPageLength: 2000,
  pageOverlapLength: 200,
  inputs: [{ name: "text", source }],
  outputs: [{ name: "textItems", targetName: "pages" }],
});
const projections = (sourceContext: string, mappings: { name: string; source: string }[]): IndexProjections => ({
  selectors: [{ targetIndexName: CHUNK_INDEX, parentKeyFieldName: "parent_id", sourceContext, mappings }],
  parameters: { projectionMode: "skipIndexingParentDocuments" },
});

/** OCR on every normalized image, merge the OCR text back into the content at each image's offset, then split the merged text into chunks. */
export function ocrSkillset(): PdfSkillset {
  return {
    name: "northbank-pdf-ocr",
    skills: [
      {
        "@odata.type": OCR_SKILL,
        name: "ocr",
        context: "/document/normalized_images/*",
        detectOrientation: true,
        inputs: [{ name: "image", source: "/document/normalized_images/*" }],
        outputs: [{ name: "text", targetName: "text" }],
      },
      {
        "@odata.type": MERGE_SKILL,
        name: "merge-ocr-text",
        context: "/document",
        insertPreTag: " ",
        insertPostTag: " ",
        inputs: [
          { name: "text", source: "/document/content" },
          { name: "itemsToInsert", source: "/document/normalized_images/*/text" },
          { name: "offsets", source: "/document/normalized_images/*/contentOffset" },
        ],
        outputs: [{ name: "mergedText", targetName: "merged_content" }],
      },
      split("/document", "/document/merged_content"),
    ],
    indexProjections: projections("/document/pages/*", [
      { name: "chunk", source: "/document/pages/*" },
      { name: "title", source: "/document/metadata_storage_name" },
    ]),
  };
}

/** Document Layout to Markdown sections (h1–h3), then split each section's content; the headings go into their own fields. */
export function layoutSkillset(): PdfSkillset {
  return {
    name: "northbank-pdf-layout",
    skills: [
      {
        "@odata.type": LAYOUT_SKILL,
        name: "layout",
        context: "/document",
        outputMode: "oneToMany",
        outputFormat: "markdown",
        markdownHeaderDepth: "h3",
        inputs: [{ name: "file_data", source: "/document/file_data" }],
        outputs: [{ name: "markdown_document", targetName: "markdown_document" }],
      },
      split("/document/markdown_document/*", "/document/markdown_document/*/content"),
    ],
    indexProjections: projections("/document/markdown_document/*/pages/*", [
      { name: "chunk", source: "/document/markdown_document/*/pages/*" },
      { name: "header_1", source: "/document/markdown_document/*/sections/h1" },
      { name: "header_2", source: "/document/markdown_document/*/sections/h2" },
      { name: "title", source: "/document/metadata_storage_name" },
    ]),
  };
}

/**
 * Every problem with a PDF pipeline: the skills must be able to run from what cracking creates (so OCR has images and
 * Layout has the file); the merge must insert the OCR text and the split must chunk the merged text (or each Layout
 * section); and the projections must read nodes the skills produce and write fields the chunk index has.
 */
export function pdfPipelineProblems(configuration: Record<string, string | boolean>, skillset: PdfSkillset, index: IndexDefinition): string[] {
  const problems: string[] = [];
  const fields = crackedFields(configuration);
  try {
    executionOrder(skillset, fields);
  } catch (e) {
    problems.push((e as Error).message);
  }
  const of = (type: string) => skillset.skills.find((s) => s["@odata.type"] === type);
  const input = (skill: Skill | undefined, name: string) => skill?.inputs.find((i) => i.name === name)?.source;
  const out = (skill: Skill | undefined, name: string) => {
    const o = skill?.outputs.find((x) => x.name === name);
    return skill && o ? outputPath(skill, o) : undefined;
  };
  const [ocr, merge, splitter, layout] = [of(OCR_SKILL), of(MERGE_SKILL), of(SPLIT_SKILL), of(LAYOUT_SKILL)];
  if (ocr && merge && input(merge, "itemsToInsert") !== out(ocr, "text")) problems.push(`the merge must insert the OCR text (${out(ocr, "text")})`);
  if (merge && splitter && input(splitter, "text") !== out(merge, "mergedText")) problems.push(`the split must chunk the merged text (${out(merge, "mergedText")})`);
  if (layout && splitter) {
    const sections = out(layout, "markdown_document");
    if (splitter.context !== `${sections}/*` || input(splitter, "text") !== `${sections}/*/content`) problems.push(`the split must run on each Layout section (${sections}/*) and chunk its content`);
  }
  const produced = [...fields.map((f) => `/document/${f}`), ...skillset.skills.flatMap((s) => s.outputs.map((o) => outputPath(s, o)))];
  const reads = (path: string) => produced.some((p) => path === p || path.startsWith(`${p}/`));
  const names = new Set(index.fields.map((f) => f.name));
  for (const selector of skillset.indexProjections.selectors) {
    if (selector.targetIndexName !== index.name) problems.push(`projection targets ${selector.targetIndexName}, not ${index.name}`);
    if (!names.has(selector.parentKeyFieldName)) problems.push(`index ${index.name} has no parent key field ${selector.parentKeyFieldName}`);
    if (!reads(selector.sourceContext)) problems.push(`projection source context ${selector.sourceContext} is not produced by any skill`);
    for (const m of selector.mappings) {
      if (!names.has(m.name)) problems.push(`index ${index.name} has no field ${m.name}`);
      if (!reads(m.source)) problems.push(`projection mapping ${m.name} reads ${m.source}, which nothing produces`);
    }
  }
  return problems;
}

/* ── A custom Web API skill: the request and response contract, checked offline ── */

export interface WebApiRecord {
  recordId: string;
  data: Record<string, unknown>;
}
export interface WebApiResponseRecord extends WebApiRecord {
  errors: { message: string }[] | null;
  warnings: { message: string }[] | null;
}

/** Every problem with a custom skill definition: an HTTPS uri, a timeout from PT1S to PT230S, a sensible batch, allowed headers. */
export function webApiSkillProblems(skill: Skill): string[] {
  const problems: string[] = [];
  if (skill["@odata.type"] !== WEB_API_SKILL) problems.push(`type must be ${WEB_API_SKILL}`);
  if (typeof skill.uri !== "string" || !skill.uri.startsWith("https://")) problems.push("uri must be HTTPS");
  if (skill.timeout !== undefined) {
    const seconds = /^PT(\d+)S$/.exec(String(skill.timeout))?.[1];
    if (!seconds || Number(seconds) < 1 || Number(seconds) > 230) problems.push("timeout must be from PT1S to PT230S");
  }
  if (skill.batchSize !== undefined && !(Number.isInteger(skill.batchSize) && (skill.batchSize as number) >= 1)) problems.push("batchSize must be a positive integer");
  if (skill.degreeOfParallelism !== undefined && !(Number.isInteger(skill.degreeOfParallelism) && (skill.degreeOfParallelism as number) >= 1 && (skill.degreeOfParallelism as number) <= 10)) problems.push("degreeOfParallelism must be from 1 to 10");
  const prohibited = ["accept", "accept-charset", "accept-encoding", "content-length", "content-type", "cookie", "host", "te", "upgrade", "via"];
  for (const header of Object.keys((skill.httpHeaders as Record<string, string>) ?? {})) if (prohibited.includes(header.toLowerCase())) problems.push(`header ${header} is not allowed`);
  return problems;
}

/** The request body the indexer sends: one record per input, each with a unique recordId and its inputs as data. */
export function webApiRequest(inputs: Record<string, unknown>[]): { values: WebApiRecord[] } {
  return { values: inputs.map((data, i) => ({ recordId: String(i), data })) };
}

/**
 * Check a response against the contract: a values array with one record per request record, each carrying a known,
 * unique recordId, a data object with every declared output, and errors and warnings (null allowed). Returns the
 * enrichments by recordId and the problems; a record with problems is not enriched.
 */
export function readWebApiResponse(request: { values: WebApiRecord[] }, response: unknown, outputs: string[]): { enriched: Record<string, Record<string, unknown>>; problems: string[] } {
  const problems: string[] = [];
  const enriched: Record<string, Record<string, unknown>> = {};
  const values = (response as { values?: unknown })?.values;
  if (!Array.isArray(values)) return { enriched, problems: ["response has no values array"] };
  if (values.length !== request.values.length) problems.push(`response has ${values.length} records for ${request.values.length} sent`);
  const sent = new Set(request.values.map((r) => r.recordId));
  const seen = new Set<string>();
  for (const record of values as Partial<WebApiResponseRecord>[]) {
    const id = record?.recordId;
    if (typeof id !== "string") { problems.push("a record has no recordId"); continue; }
    if (!sent.has(id)) { problems.push(`record ${id} was not sent and is discarded`); continue; }
    if (seen.has(id)) { problems.push(`record ${id} appears twice`); delete enriched[id]; continue; }
    seen.add(id);
    const own: string[] = [];
    if (!record.data || typeof record.data !== "object") own.push(`record ${id} has no data object`);
    if (!("errors" in record) || !("warnings" in record)) own.push(`record ${id} needs errors and warnings (null is allowed)`);
    for (const name of outputs) if (record.data && !(name in record.data)) own.push(`record ${id} has no output ${name}`);
    if (Array.isArray(record.errors) && record.errors.length) own.push(`record ${id} failed: ${record.errors.map((e) => e.message).join("; ")}`);
    if (own.length) problems.push(...own);
    else enriched[id] = record.data!;
  }
  for (const id of sent) if (!seen.has(id)) problems.push(`record ${id} is missing from the response`);
  return { enriched, problems };
}
