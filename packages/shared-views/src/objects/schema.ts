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
