import { continuousProblem, draftProblem } from "../objects/schema.js";
import type { Field, ViewObject } from "../objects/view-object.js";
import type { ViewTypes } from "../objects/view-type.js";

/** A change of the hub, numbered by its one sequence. */
export type HubEvent =
  | { seq: number; kind: "published"; id: string }
  | { seq: number; kind: "field"; id: string; field: string; value: unknown; by: string }
  | { seq: number; kind: "removed"; id: string };

/** Why a write was refused (the profile's refusal codes):
 * - `gone`: no such object (or one its writer may not see);
 * - `not-writable`: no such field (or one its writer may not write);
 * - `invalid`: the value does not fit the field's schema;
 * - `stale`: changed by someone else since the version its writer saw (versioned fields). */
export type Refusal = "stale" | "invalid" | "not-writable" | "gone";

/** A write's or a run's answer: the change's number, or why it was refused. */
export type Outcome =
  | { accepted: true; seq: number; duplicate?: boolean }
  | { accepted: false; refusal: Refusal; detail?: string };

/** A write of one field's whole value. */
export interface FieldWrite {
  /** The object's id. */
  id: string;
  field: string;
  value: unknown;
  /** Who writes: a client id. */
  by: string;
  /** The writer's session and its increasing number for this write in it (the wire's call id
   * `<session>-<n>`): a write re-sent with a number at or below the last applied one is answered
   * `duplicate` and not applied again. */
  session?: string;
  writeId?: number;
  /** The object version the writer saw (for versioned fields; not checked yet). */
  base?: number;
}

/**
 * The authority over a set of published view objects: it publishes and removes them, numbers every
 * change with one sequence, and delivers the changes to its subscribers in that order.
 */
export class ViewHub {
  /** The number of the last change. */
  seq = 0;
  private readonly objects = new Map<string, ViewObject>();
  private readonly listeners = new Set<(event: HubEvent) => void>();
  private readonly queue: HubEvent[] = [];
  /** Per writer session (`by#session`): the number and seq of its last applied write. */
  private readonly writers = new Map<string, { writeId: number; seq: number }>();
  private draining = false;

  /** `types`: the view types of the objects this hub serves, by name. */
  constructor(readonly types: ViewTypes = {}) {}

  get(id: string): ViewObject | undefined {
    return this.objects.get(id);
  }

  /** The published objects, in the order they were published. */
  list(): ViewObject[] {
    return [...this.objects.values()];
  }

  /** Receives every change from now on, in sequence order; returns the unsubscriber. */
  subscribe(listener: (event: HubEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Publishes `object` under its id (which must be new here); its version becomes this change's
   * number. */
  publish<T extends ViewObject>(object: T): T {
    if (this.objects.has(object.id)) throw new Error(`already published: ${object.id}`);
    const seq = ++this.seq;
    object.version = seq;
    this.objects.set(object.id, object);
    this.emit({ seq, kind: "published", id: object.id });
    return object;
  }

  /** Removes the object with this id; false if none is published. */
  remove(id: string): boolean {
    if (!this.objects.delete(id)) return false;
    this.emit({ seq: ++this.seq, kind: "removed", id });
    return true;
  }

  /** Checks a write and applies it, ordered after every earlier change: the field takes the
   * value, the object the write's number as its version. Drafts and continuous fields: the last
   * writer wins (a continuous value whole, never merged). Then the
   * field and the object are notified (`onUpdate`), after the hub's own listeners. */
  write(w: FieldWrite): Outcome {
    const object = this.objects.get(w.id);
    if (!object) return { accepted: false, refusal: "gone" };
    const field = Object.hasOwn(object.fields, w.field) ? object.fields[w.field] : undefined;
    if (!field) return { accepted: false, refusal: "not-writable", detail: `no field ${w.field}` };
    const writer = w.session !== undefined ? `${w.by}#${w.session}` : undefined;
    const last = writer !== undefined ? this.writers.get(writer) : undefined;
    if (last && w.writeId !== undefined && w.writeId <= last.writeId) {
      return { accepted: true, seq: last.seq, duplicate: true };
    }
    const problem = this.check(field, w.value);
    if (problem) return { accepted: false, refusal: "invalid", detail: `${w.field} ${problem}` };
    const seq = ++this.seq;
    field.value = structuredClone(w.value);
    object.version = seq;
    if (writer !== undefined && w.writeId !== undefined) {
      this.writers.set(writer, { writeId: w.writeId, seq });
    }
    try {
      this.emit({ seq, kind: "field", id: w.id, field: w.field, value: field.value, by: w.by });
    } finally {
      // After the event, so a write derived in an `onUpdate` listener is ordered after this one.
      field.notify();
      object.notify();
    }
    return { accepted: true, seq };
  }

  /** What is wrong with `value` for `field`, by its policy: a continuous value is checked whole
   * against the schema; the others take a draft's check for now. */
  private check(field: Field, value: unknown): string | undefined {
    if (field.policy === "continuous") return continuousProblem(field.schema, value);
    return draftProblem(field.schema, value);
  }

  /** Delivers events in sequence order, also when a listener changes the hub while handling one.
   * A throwing listener stops no other: once the queue is empty, its error is rethrown (an
   * `AggregateError` when several threw). */
  private emit(event: HubEvent): void {
    this.queue.push(event);
    if (this.draining) return;
    this.draining = true;
    const errors: unknown[] = [];
    try {
      for (let next = this.queue.shift(); next; next = this.queue.shift()) {
        for (const listener of [...this.listeners]) {
          try {
            listener(next);
          } catch (error) {
            errors.push(error);
          }
        }
      }
    } finally {
      this.draining = false;
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, `${errors.length} listeners threw`);
  }
}
