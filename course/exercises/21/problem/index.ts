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
  // TODO: two skills with context /document: language detection over /document/chunk (languageCode → language), then key phrases over /document/chunk in /document/language (keyPhrases), defaultLanguageCode en, maxKeyPhraseCount 10.
  throw new Error("Not implemented: northbankSkillset");
}

/** Where a skill output lands in the enrichment tree: the skill's context plus the target name (or the output name). */
export function outputPath(skill: Skill, output: SkillOutput): string {
  // TODO: <context>/<targetName or name>.
  throw new Error("Not implemented: outputPath");
}

const covers = (available: string, path: string) => path === available || path.startsWith(`${available}/`);

/**
 * The order skills can run in. The service orders skills by their inputs and outputs, not by their position in the
 * array, so a skill runs once every path it reads exists. Unknown inputs, duplicate outputs and cycles are errors.
 */
export function executionOrder(skillset: Skillset, sourceFields: string[]): string[] {
  // TODO: collect every output path (duplicates are errors); check every input is a source field or some output; then repeatedly run the skills whose inputs exist, in array order; none ready means a cycle.
  throw new Error("Not implemented: executionOrder");
}

export function getPath(tree: EnrichmentTree, path: string): unknown {
  // TODO: walk the tree along the path segments; undefined when a segment is missing.
  throw new Error("Not implemented: getPath");
}

function setPath(tree: EnrichmentTree, path: string, value: unknown): void {
  const parts = path.split("/").filter(Boolean);
  let node = tree as unknown as Record<string, unknown>;
  for (const part of parts.slice(0, -1)) node = (node[part] ??= {}) as Record<string, unknown>;
  node[parts.at(-1)!] = value;
}

/** Run a skillset over one source document, offline, with stand-in implementations. Only the /document context is modelled. */
export function enrich(source: Record<string, unknown>, skillset: Skillset, implementations: Record<string, SkillImplementation>): EnrichmentTree {
  // TODO: tree { document: copy }, then for each skill in executionOrder: read inputs with getPath, call the implementation for its @odata.type, write outputs at outputPath. Only context /document.
  throw new Error("Not implemented: enrich");
}

/** Output field mappings: enrichment nodes to top-level index fields. A missing node is a warning; an unknown field is an error. */
export function applyOutputFieldMappings(
  tree: EnrichmentTree,
  mappings: { sourceFieldName: string; targetFieldName: string }[],
  index: IndexDefinition,
): { fields: Record<string, unknown>; warnings: string[] } {
  // TODO: for each mapping: source must start with /document, target must be an index field; a missing node is a warning, otherwise copy the value.
  throw new Error("Not implemented: applyOutputFieldMappings");
}

/** A second indexer over the same blobs that runs the skillset and maps its outputs into the pull index. */
export function enrichIndexerDefinition(): Indexer {
  // TODO: ENRICH_INDEXER over DATA_SOURCE into PULL_INDEX with SKILLSET, jsonArray, .json, and output field mappings for language and keyPhrases.
  throw new Error("Not implemented: enrichIndexerDefinition");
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
  // TODO: dataToExtract contentAndMetadata and parsingMode default; OCR adds imageAction generateNormalizedImages,
  // TODO: Layout adds allowSkillsetToReadFileData true.
  throw new Error("Not implemented: pdfIndexerConfiguration");
}

/** The paths document cracking creates for this configuration, as source fields for executionOrder. */
export function crackedFields(configuration: Record<string, string | boolean>): string[] {
  // TODO: content, metadata_storage_name and metadata_storage_path; normalized_images when imageAction is set and not "none";
  // TODO: file_data when allowSkillsetToReadFileData is true.
  throw new Error("Not implemented: crackedFields");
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
  // TODO: OCR (context /document/normalized_images/*, image → text), the merge (text = /document/content, itemsToInsert = the OCR
  // TODO: text, offsets = /document/normalized_images/*/contentOffset → merged_content) and split("/document", the merged text),
  // TODO: named northbank-pdf-ocr, with projections("/document/pages/*", chunk ← each page, title ← metadata_storage_name).
  throw new Error("Not implemented: ocrSkillset");
}

/** Document Layout to Markdown sections (h1–h3), then split each section's content; the headings go into their own fields. */
export function layoutSkillset(): PdfSkillset {
  // TODO: Document Layout (context /document, oneToMany, markdown, h3, file_data → markdown_document) and a split on each
  // TODO: section's content; projections from /document/markdown_document/*/pages/* to chunk, header_1 (h1), header_2 (h2), title.
  throw new Error("Not implemented: layoutSkillset");
}

/**
 * Every problem with a PDF pipeline: the skills must be able to run from what cracking creates (so OCR has images and
 * Layout has the file); the merge must insert the OCR text and the split must chunk the merged text (or each Layout
 * section); and the projections must read nodes the skills produce and write fields the chunk index has.
 */
export function pdfPipelineProblems(configuration: Record<string, string | boolean>, skillset: PdfSkillset, index: IndexDefinition): string[] {
  // TODO: executionOrder over crackedFields (its error is a problem); the merge's itemsToInsert must be the OCR text output and the
  // TODO: split's text the merged text; with Layout, the split runs on <markdown_document>/* over its /content.
  // TODO: projections: target index, parent key field, a produced source context, and each mapping's field and source.
  throw new Error("Not implemented: pdfPipelineProblems");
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
  // TODO: the Web API skill type, an https:// uri, timeout PT1S–PT230S, batchSize a positive integer, degreeOfParallelism 1–10,
  // TODO: and none of the prohibited headers (Accept, Accept-Charset, Accept-Encoding, Content-Length, Content-Type, Cookie, Host, TE, Upgrade, Via).
  throw new Error("Not implemented: webApiSkillProblems");
}

/** The request body the indexer sends: one record per input, each with a unique recordId and its inputs as data. */
export function webApiRequest(inputs: Record<string, unknown>[]): { values: WebApiRecord[] } {
  // TODO: { values: [{ recordId: "0", data }, { recordId: "1", data }, …] }.
  throw new Error("Not implemented: webApiRequest");
}

/**
 * Check a response against the contract: a values array with one record per request record, each carrying a known,
 * unique recordId, a data object with every declared output, and errors and warnings (null allowed). Returns the
 * enrichments by recordId and the problems; a record with problems is not enriched.
 */
export function readWebApiResponse(request: { values: WebApiRecord[] }, response: unknown, outputs: string[]): { enriched: Record<string, Record<string, unknown>>; problems: string[] } {
  // TODO: no values array → that problem only. Count mismatch; unknown recordIds discarded; duplicates dropped; each record needs
  // TODO: a data object, errors and warnings (null allowed), every output, and no errors to be enriched; list missing recordIds.
  throw new Error("Not implemented: readWebApiResponse");
}
