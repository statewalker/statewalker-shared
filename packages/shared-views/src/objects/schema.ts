/** The subset of JSON Schema a field is typed by. */
export interface FieldSchema {
  type?: "string" | "number" | "integer" | "boolean" | "object" | "array" | "null";
  title?: string;
  description?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  /** Properties an object value must have (for `type: "object"`). */
  required?: readonly string[];
  properties?: Readonly<Record<string, FieldSchema>>;
  /** The value may also be null (a map's picked point before anything is picked). */
  nullable?: boolean;
}

function kindOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

const SCALARS = new Set(["string", "number", "integer", "boolean"]);

/** Why `value` cannot be a draft of a field typed by `schema`, or undefined when it can. A draft
 * holds what is being typed, so only the kind of value is checked: a value of the schema's type,
 * any text for a scalar field (`48.` in a number field), or null (cleared). Ranges, lengths and
 * required properties wait for a submit. */
export function draftProblem(schema: FieldSchema, value: unknown): string | undefined {
  if (value === undefined) return "no value";
  const kind = kindOf(value);
  const want = schema.type;
  if (!want || kind === "null") return undefined;
  if (kind === "string" && SCALARS.has(want)) return undefined;
  if (kind === want || (want === "integer" && kind === "number")) return undefined;
  return `must be ${want === "integer" ? "a number" : `${/^[aeiou]/.test(want) ? "an" : "a"} ${want}`}`;
}

/** Why `value` cannot be a continuous field's value, or undefined when it can. A continuous value
 * (a map's center and zoom) is written whole, as one value, so all of its schema is checked: its
 * type (no text for a number), its required properties, each property in turn, ranges and
 * lengths; null only where the schema is nullable. */
export function continuousProblem(schema: FieldSchema, value: unknown): string | undefined {
  return wholeProblem(schema, value, "");
}

function wholeProblem(schema: FieldSchema, value: unknown, at: string): string | undefined {
  if (value === undefined) return `${at}is missing`;
  const kind = kindOf(value);
  const want = schema.type;
  if (kind === "null") {
    return !want || want === "null" || schema.nullable ? undefined : `${at}must not be null`;
  }
  if (want) {
    const fits =
      kind === want ||
      (want === "integer" && kind === "number" && Number.isInteger(value as number));
    if (!fits) {
      const what =
        want === "integer" ? "an integer" : `${/^[aeiou]/.test(want) ? "an" : "a"} ${want}`;
      return `${at}must be ${what}`;
    }
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return `${at}must be a finite number`;
    if (schema.minimum !== undefined && value < schema.minimum)
      return `${at}must be at least ${schema.minimum}`;
    if (schema.maximum !== undefined && value > schema.maximum)
      return `${at}must be at most ${schema.maximum}`;
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength)
      return `${at}is too short`;
    if (schema.maxLength !== undefined && value.length > schema.maxLength)
      return `${at}is too long`;
  }
  if (kind === "object") {
    const o = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(o, key) || o[key] === undefined) return `${at}${key} is missing`;
    }
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      if (!Object.hasOwn(o, key)) continue;
      const problem = wholeProblem(sub, o[key], `${at}${key} `);
      if (problem) return problem;
    }
  }
  return undefined;
}
