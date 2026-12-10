import { BaseClass } from "@statewalker/shared-baseclass";
import type { FieldSchema } from "./schema.js";

/** A plain JSON object. */
export type Json = Record<string, unknown>;

/**
 * How a field settles concurrent writes (the hub enforces it):
 * - `draft`: the last writer wins, nothing checked until a submit;
 * - `versioned`: the first write against the version its writer saw wins;
 * - `continuous`: one atomic value written often (a map's center and zoom), the last writer wins.
 */
export type FieldPolicy = "draft" | "versioned" | "continuous";

/** A value of a view object that subscribers may write. */
export class Field extends BaseClass {
  name = "";
  label = "";
  schema: FieldSchema = {};
  policy: FieldPolicy = "draft";
  value: unknown = null;
}

/** A named act on a view object: a button, a menu item, a command. */
export class Action extends BaseClass {
  name = "";
  label = "";
  enabled = true;
}

/**
 * A reactive, serializable data object an app publishes to show data and take input. It stays on
 * the hub's side: subscribers only ever see its surface.
 */
export class ViewObject extends BaseClass {
  /** Its address: the id of its surface. */
  id: string;
  /** Its view type's name, which selects its A2UI form. */
  type = "ViewObject";
  /** The hub's sequence number of its last change. */
  version = 0;
  title = "";
  /** Data to show (read-only for subscribers). */
  data: Json = {};
  fields: Record<string, Field> = {};
  actions: Record<string, Action> = {};

  constructor(id = "") {
    super();
    this.id = id;
  }

  protected addField(
    name: string,
    schema: FieldSchema,
    value: unknown = null,
    policy: FieldPolicy = "draft",
  ): Field {
    if (!name) throw new Error("a field name must not be empty");
    const field = new Field();
    Object.assign(field, { name, label: schema.title ?? name, schema, value, policy });
    this.fields[name] = field;
    return field;
  }

  protected addAction(name: string, label: string, enabled = true): Action {
    const action = new Action();
    Object.assign(action, { name, label, enabled });
    this.actions[name] = action;
    return action;
  }

  /** A field's value. */
  value<T = unknown>(field: string): T {
    return this.fields[field]?.value as T;
  }
}
