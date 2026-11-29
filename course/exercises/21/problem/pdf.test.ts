import { describe, test } from "vitest";
import assert from "node:assert/strict";
import { type IndexDefinition } from "./northbank.ts";
import {
  CHUNK_INDEX,
  LAYOUT_SKILL,
  MERGE_SKILL,
  OCR_SKILL,
  WEB_API_SKILL,
  crackedFields,
  executionOrder,
  layoutSkillset,
  ocrSkillset,
  pdfIndexerConfiguration,
  pdfPipelineProblems,
  readWebApiResponse,
  webApiRequest,
  webApiSkillProblems,
  type Skill,
} from "./index.ts";

const chunkIndex: IndexDefinition = {
  name: CHUNK_INDEX,
  fields: ["chunk_id", "parent_id", "chunk", "title", "header_1", "header_2"].map((name) => ({ name, type: "Edm.String", key: name === "chunk_id" })),
};

describe("PDFs with OCR", () => {
  test("OCR needs normalized images: imageAction creates them during cracking", () => {
    assert.deepEqual(pdfIndexerConfiguration("ocr"), { dataToExtract: "contentAndMetadata", parsingMode: "default", imageAction: "generateNormalizedImages" });
    assert.ok(crackedFields(pdfIndexerConfiguration("ocr")).includes("normalized_images"));
    assert.ok(!crackedFields({ ...pdfIndexerConfiguration("ocr"), imageAction: "none" }).includes("normalized_images"));
  });

  test("OCR runs per image, before the merge, and the split chunks the merged text", () => {
    const skillset = ocrSkillset();
    const ocr = skillset.skills.find((s) => s["@odata.type"] === OCR_SKILL)!;
    assert.equal(ocr.context, "/document/normalized_images/*");
    assert.deepEqual(executionOrder(skillset, crackedFields(pdfIndexerConfiguration("ocr"))), ["ocr", "merge-ocr-text", "split-pages"]);
    assert.deepEqual(pdfPipelineProblems(pdfIndexerConfiguration("ocr"), skillset, chunkIndex), []);
  });

  test("without imageAction the OCR skill reads a path nothing creates", () => {
    const problems = pdfPipelineProblems({ dataToExtract: "contentAndMetadata", parsingMode: "default" }, ocrSkillset(), chunkIndex);
    assert.match(problems.join(), /ocr input image reads \/document\/normalized_images\/\*, which nothing produces/);
  });

  test("a merge that doesn't insert the OCR text, or a split over the raw content, is caught", () => {
    const skillset = ocrSkillset();
    const merge = skillset.skills.find((s) => s["@odata.type"] === MERGE_SKILL)!;
    merge.inputs = merge.inputs.map((i) => (i.name === "itemsToInsert" ? { ...i, source: "/document/normalized_images/*/contentOffset" } : i));
    skillset.skills.at(-1)!.inputs = [{ name: "text", source: "/document/content" }];
    const problems = pdfPipelineProblems(pdfIndexerConfiguration("ocr"), skillset, chunkIndex).join("\n");
    assert.match(problems, /merge must insert the OCR text \(\/document\/normalized_images\/\*\/text\)/);
    assert.match(problems, /split must chunk the merged text \(\/document\/merged_content\)/);
  });

  test("each chunk is projected into the chunk index, keyed to its parent PDF", () => {
    const { selectors, parameters } = ocrSkillset().indexProjections;
    assert.deepEqual(selectors[0].mappings.map((m) => [m.name, m.source]), [["chunk", "/document/pages/*"], ["title", "/document/metadata_storage_name"]]);
    assert.equal(selectors[0].parentKeyFieldName, "parent_id");
    assert.equal(parameters.projectionMode, "skipIndexingParentDocuments");
    const thin: IndexDefinition = { ...chunkIndex, fields: chunkIndex.fields.filter((f) => f.name !== "title" && f.name !== "parent_id") };
    const problems = pdfPipelineProblems(pdfIndexerConfiguration("ocr"), ocrSkillset(), thin).join("\n");
    assert.match(problems, /no parent key field parent_id/);
    assert.match(problems, /no field title/);
  });
});

describe("PDFs with Document Layout", () => {
  test("Layout reads the file itself, so the indexer must allow it to", () => {
    assert.deepEqual(pdfIndexerConfiguration("layout"), { dataToExtract: "contentAndMetadata", parsingMode: "default", allowSkillsetToReadFileData: true });
    const layout = layoutSkillset().skills.find((s) => s["@odata.type"] === LAYOUT_SKILL)!;
    assert.deepEqual([layout.outputMode, layout.outputFormat, layout.markdownHeaderDepth, layout.inputs[0].source], ["oneToMany", "markdown", "h3", "/document/file_data"]);
    assert.match(pdfPipelineProblems({ dataToExtract: "contentAndMetadata", parsingMode: "default" }, layoutSkillset(), chunkIndex).join(), /file_data reads \/document\/file_data, which nothing produces/);
  });

  test("the split runs on each section, and headings land in their own fields", () => {
    assert.deepEqual(pdfPipelineProblems(pdfIndexerConfiguration("layout"), layoutSkillset(), chunkIndex), []);
    const mappings = layoutSkillset().indexProjections.selectors[0].mappings;
    assert.deepEqual(mappings.find((m) => m.name === "header_1"), { name: "header_1", source: "/document/markdown_document/*/sections/h1" });
    const wrong = layoutSkillset();
    wrong.skills[1] = { ...wrong.skills[1], context: "/document", inputs: [{ name: "text", source: "/document/content" }] };
    assert.match(pdfPipelineProblems(pdfIndexerConfiguration("layout"), wrong, chunkIndex).join(), /split must run on each Layout section/);
  });
});

describe("a custom Web API skill's contract", () => {
  const skill: Skill = { "@odata.type": WEB_API_SKILL, name: "product-codes", context: "/document", uri: "https://skills.northbank.example/api/codes", timeout: "PT60S", batchSize: 10, degreeOfParallelism: 2, httpHeaders: { "x-functions-key": "set-at-deploy" }, inputs: [{ name: "text", source: "/document/content" }], outputs: [{ name: "codes" }] };

  test("the definition: HTTPS, a timeout of at most 230 s, a bounded parallelism, no reserved headers", () => {
    assert.deepEqual(webApiSkillProblems(skill), []);
    const bad = { ...skill, uri: "http://x", timeout: "PT300S", batchSize: 0, degreeOfParallelism: 11, httpHeaders: { Host: "evil" } };
    assert.equal(webApiSkillProblems(bad).length, 5);
  });

  test("each request record has a unique recordId and its inputs as data", () => {
    assert.deepEqual(webApiRequest([{ text: "a" }, { text: "b" }]), { values: [{ recordId: "0", data: { text: "a" } }, { recordId: "1", data: { text: "b" } }] });
  });

  test("a valid response is matched by recordId, in any order", () => {
    const request = webApiRequest([{ text: "a" }, { text: "b" }]);
    const response = { values: [{ recordId: "1", data: { codes: ["NB-2"] }, errors: null, warnings: null }, { recordId: "0", data: { codes: [] }, errors: [], warnings: [] }] };
    assert.deepEqual(readWebApiResponse(request, response, ["codes"]), { enriched: { "1": { codes: ["NB-2"] }, "0": { codes: [] } }, problems: [] });
  });

  test("a broken response enriches nothing it can't trust, and says why", () => {
    const request = webApiRequest([{ text: "a" }, { text: "b" }, { text: "c" }]);
    const response = {
      values: [
        { recordId: "0", data: { codes: [] } },
        { recordId: "1", data: {}, errors: null, warnings: null },
        { recordId: "9", data: { codes: [] }, errors: null, warnings: null },
        { recordId: "2", data: { codes: [] }, errors: [{ message: "upstream timeout" }], warnings: null },
      ],
    };
    const { enriched, problems } = readWebApiResponse(request, response, ["codes"]);
    assert.deepEqual(enriched, {});
    for (const expected of [/4 records for 3 sent/, /record 0 needs errors and warnings/, /record 1 has no output codes/, /record 9 was not sent/, /record 2 failed: upstream timeout/]) assert.match(problems.join("\n"), expected);
    assert.deepEqual(readWebApiResponse(request, { value: [] }, ["codes"]).problems, ["response has no values array"]);
  });
});
