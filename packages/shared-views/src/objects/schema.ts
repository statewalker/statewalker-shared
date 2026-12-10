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
