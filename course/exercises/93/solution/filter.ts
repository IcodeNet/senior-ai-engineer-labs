// The OData filter checker from step 2.3 (Query syntax and OData filters). You do not need to change this file.
import { effectiveAttributes, isVector, type Field } from "./schema.ts";
import { tokenizeFilter, type Token } from "./odata.ts";

export interface FilterProblem {
  rule: "syntax" | "unknown-field" | "not-filterable" | "type-mismatch";
  message: string;
}

const LITERALS: Record<string, string[]> = {
  "Edm.String": ["string"],
  "Edm.Boolean": ["boolean"],
  "Edm.Int32": ["number"],
  "Edm.Int64": ["number"],
  "Edm.Double": ["number"],
  "Edm.DateTimeOffset": ["datetime"],
};

/** Check a filter against the schema the way the service would: syntax, field existence, filterability and literal types. */
export function validateFilter(filter: string, fields: Field[]): FilterProblem[] {
  let tokens: Token[];
  try {
    tokens = tokenizeFilter(filter);
  } catch (error) {
    return [{ rule: "syntax", message: (error as Error).message }];
  }
  const problems: FilterProblem[] = [];
  const byName = new Map(fields.map((f) => [f.name, f]));
  let i = 0;
  const peek = () => tokens[i];
  const fail = (message: string): never => {
    throw new Error(`syntax: ${message}`);
  };

  const checkField = (name: string): Field | undefined => {
    const field = byName.get(name);
    if (!field) {
      problems.push({ rule: "unknown-field", message: `${name} is not a field in the index` });
      return undefined;
    }
    if (isVector(field.type) || !effectiveAttributes(field).filterable) {
      problems.push({ rule: "not-filterable", message: `${name} is not filterable` });
      return undefined;
    }
    return field;
  };

  const comparison = () => {
    const name = peek();
    if (name?.kind !== "field") fail(`expected a field, found ${name ? `'${name.value}'` : "the end"}`);
    i++;
    const op = peek();
    if (op?.kind !== "op") {
      // A bare field is a valid Boolean expression only for Edm.Boolean fields.
      const field = checkField(name.value);
      if (field && field.type !== "Edm.Boolean")
        problems.push({ rule: "type-mismatch", message: `${name.value} is ${field.type}; only a Boolean field can stand alone` });
      return;
    }
    i++;
    const literal = peek();
    if (!literal || !["string", "number", "boolean", "null", "datetime"].includes(literal.kind)) fail(`expected a literal after ${op.value}`);
    i++;
    const field = checkField(name.value);
    if (!field || literal.kind === "null") return;
    const allowed = LITERALS[field.type];
    if (!allowed) {
      problems.push({ rule: "type-mismatch", message: `${name.value} is ${field.type}; collections need any/all, outside this subset` });
      return;
    }
    if (!allowed.includes(literal.kind))
      problems.push({ rule: "type-mismatch", message: `${name.value} is ${field.type} but is compared with a ${literal.kind} literal (${literal.value})` });
    else if (field.type === "Edm.Boolean" && op.value !== "eq" && op.value !== "ne")
      problems.push({ rule: "type-mismatch", message: `${name.value} is Edm.Boolean: use eq or ne` });
  };

  const factor = (): void => {
    const token = peek();
    if (token?.kind === "not") {
      i++;
      const next = tokens[i + 1];
      if (peek()?.kind === "field" && next?.kind === "op") fail("not binds tighter than comparisons: write not (field op value)");
      factor();
      return;
    }
    if (token?.kind === "lparen") {
      i++;
      expression();
      if (peek()?.kind !== "rparen") fail("missing ')'");
      i++;
      return;
    }
    comparison();
  };
  const conjunction = () => {
    factor();
    while (peek()?.kind === "and") {
      i++;
      factor();
    }
  };
  const expression = (): void => {
    conjunction();
    while (peek()?.kind === "or") {
      i++;
      conjunction();
    }
  };

  try {
    if (tokens.length === 0) fail("empty filter");
    expression();
    if (i < tokens.length) fail(`unexpected '${tokens[i].value}'`);
  } catch (error) {
    return [{ rule: "syntax", message: (error as Error).message }];
  }
  return problems;
}
