import { continuousProblem, draftProblem, submitProblem } from "../objects/schema.js";
import type { Field, Json, ViewObject } from "../objects/view-object.js";
import type { ViewTypes } from "../objects/view-type.js";

/** A change of the hub, numbered by its one sequence. */
export type HubEvent =
  | { seq: number; kind: "published"; id: string }
  | {
      seq: number;
      kind: "field";
      id: string;
      field: string;
      value: unknown;
      by: string;
      /** The writer's session, when the write named one. */
      session?: string;
    }
  | { seq: number; kind: "removed"; id: string };

/** Why a write was refused (the profile's refusal codes):
 * - `gone`: no such object (or one its writer may not see);
 * - `not-writable`: no such field (or one its writer may not write);
 * - `invalid`: the value does not fit the field's schema;
 * - `stale`: changed by someone else since the version its writer saw (versioned fields and
 *   actions);
 * - `disabled`: the action is not enabled;
 * - `unhandled`: no handler runs the action. */
export type Refusal = "stale" | "invalid" | "not-writable" | "gone" | "disabled" | "unhandled";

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
  /** The object version the writer saw: a write to a versioned field is refused `stale` when
   * someone else changed the object after it. Without one (the app's own writes), not checked. */
  base?: number;
  /** The write this one derives from (an app's reaction to a subscriber's write): the stale check
   * counts it as that writer's own change, so it never makes that writer's next write or submit
   * stale. */
  cause?: { by: string; session?: string };
  /** A subscriber's write: to a versioned field it needs a `base`, or it is refused `stale` (once
   * access and the field are checked). */
  requireBase?: boolean;
}

/** A run of an object's action. */
export interface ActionRun {
  /** The object's id. */
  id: string;
  action: string;
  /** Who runs it: a client id. */
  by: string;
  /** The runner's session: its own changes since `base` do not make the run stale. */
  session?: string;
  /** The object version the runner saw: the run is refused `stale` when someone else changed the
   * object after it. Without one (the app's own runs), not checked. */
  base?: number;
  /** What the action event carried besides its base. */
  input?: Json;
  /** A subscriber's run: a submit needs a `base`, or it is refused `stale` (once access, the
   * action, its enabling and its handler are checked). */
  requireBase?: boolean;
}

/** What an action's handler gets. */
export interface ActionContext {
  hub: ViewHub;
  object: ViewObject;
  input: Json;
  by: string;
}

/** Runs an action; returns nothing when done, or why it refuses. */
export type ActionHandler = (
  context: ActionContext,
) => ActionRefusal | undefined | Promise<ActionRefusal | undefined>;

/** A handler's refusal. */
export interface ActionRefusal {
  refusal: "invalid" | "stale";
  detail?: string;
}

/** How many changes per object the stale check remembers; an older base is refused `stale`. */
const KEEP_CHANGES = 1000;

/**
 * Who sees and writes what, asked per subscriber (its `hello.clientId`) and per writer (a write's
 * `by`). A missing check allows: without a policy every subscriber sees every object and may
 * write every field. The policy is asked again on each change of an object, so it may depend on
 * the object's state.
 */
export interface AccessPolicy {
  /** Whether `clientId` sees `object`: a hidden object is never sent to it, and its writes to it
   * are refused `gone`, as for an object that does not exist. */
  canSee?(clientId: string, object: ViewObject): boolean;
  /** Whether `clientId` may write `field` of `object` (one it sees): a forbidden write is refused
   * `not-writable`, and the field is rendered read-only in that subscriber's surface. */
  canWrite?(clientId: string, object: ViewObject, field: string): boolean;
}

export interface ViewHubOptions {
  /** Who sees and writes what (default: everyone everything). */
  access?: AccessPolicy;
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
  /** Per object: who made its remembered changes (for the stale check), oldest first. */
  private readonly changes = new Map<string, { seq: number; writer: string }[]>();
  /** Per object: changes up to this seq are forgotten. */
  private readonly forgotten = new Map<string, number>();
  private readonly handlers = new Map<string, ActionHandler>();
  /** Per object: the end of its runs so far (they run one at a time). */
  private readonly runs = new Map<string, Promise<void>>();
  private draining = false;

  /** Who sees and writes what (empty: everyone everything). */
  readonly access: AccessPolicy;

  /** `types`: the view types of the objects this hub serves, by name. */
  constructor(
    readonly types: ViewTypes = {},
    options: ViewHubOptions = {},
  ) {
    this.access = options.access ?? {};
  }

  get(id: string): ViewObject | undefined {
    return this.objects.get(id);
  }

  /** The published objects, in the order they were published. */
  list(): ViewObject[] {
    return [...this.objects.values()];
  }

  /** Whether `clientId` sees `object` (the access policy's `canSee`; true without one). */
  canSee(clientId: string, object: ViewObject): boolean {
    return this.access.canSee?.(clientId, object) ?? true;
  }

  /** Whether `clientId` may write `field` of `object` (the access policy's `canWrite`; true
   * without one). It does not ask `canSee`. */
  canWrite(clientId: string, object: ViewObject, field: string): boolean {
    return this.access.canWrite?.(clientId, object, field) ?? true;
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
    this.forgotten.set(object.id, seq);
    this.emit({ seq, kind: "published", id: object.id });
    return object;
  }

  /** Removes the object with this id; false if none is published. */
  remove(id: string): boolean {
    if (!this.objects.delete(id)) return false;
    this.changes.delete(id);
    this.forgotten.delete(id);
    this.emit({ seq: ++this.seq, kind: "removed", id });
    return true;
  }

  /** Checks a write and applies it, ordered after every earlier change (its writer `by` must see
   * the object and may write the field, by the access policy): the field takes the value, the
   * object the write's number as its version. Drafts and continuous fields: the last writer wins
   * (a continuous value whole, never merged). Then the
   * field and the object are notified (`onUpdate`), after the hub's own listeners. */
  write(w: FieldWrite): Outcome {
    const object = this.objects.get(w.id);
    // A hidden object is answered as a missing one, before anything about it is looked at.
    if (!object || !this.canSee(w.by, object)) return { accepted: false, refusal: "gone" };
    const field = Object.hasOwn(object.fields, w.field) ? object.fields[w.field] : undefined;
    if (!field) return { accepted: false, refusal: "not-writable", detail: `no field ${w.field}` };
    if (!this.canWrite(w.by, object, w.field)) {
      return { accepted: false, refusal: "not-writable", detail: w.field };
    }
    const writer = w.session !== undefined ? `${w.by}#${w.session}` : undefined;
    const last = writer !== undefined ? this.writers.get(writer) : undefined;
    if (last && w.writeId !== undefined && w.writeId <= last.writeId) {
      return { accepted: true, seq: last.seq, duplicate: true };
    }
    if (field.policy === "versioned" && w.base === undefined && w.requireBase) {
      return { accepted: false, refusal: "stale", detail: "no base version" };
    }
    if (field.policy === "versioned" && w.base !== undefined) {
      const by = this.changedByOthers(object, w.base, writer ?? w.by);
      if (by !== undefined) {
        return { accepted: false, refusal: "stale", detail: `changed by ${by} since ${w.base}` };
      }
    }
    const problem = this.check(field, w.value);
    if (problem) return { accepted: false, refusal: "invalid", detail: `${w.field} ${problem}` };
    const seq = ++this.seq;
    field.value = structuredClone(w.value);
    object.version = seq;
    const cause =
      w.cause && (w.cause.session !== undefined ? `${w.cause.by}#${w.cause.session}` : w.cause.by);
    this.remember(object.id, seq, cause ?? writer ?? w.by);
    if (writer !== undefined && w.writeId !== undefined) {
      this.writers.set(writer, { writeId: w.writeId, seq });
    }
    try {
      const { id, field: name, by, session } = w;
      const value = field.value;
      this.emit({
        seq,
        kind: "field",
        id,
        field: name,
        value,
        by,
        ...(session !== undefined ? { session } : {}),
      });
    } finally {
      // After the event, so a write derived in an `onUpdate` listener is ordered after this one.
      field.notify();
      object.notify();
    }
    return { accepted: true, seq };
  }

  /** Binds the handler of an action for every object of a type; returns the unbinder. */
  handle(type: string, action: string, handler: ActionHandler): () => void {
    const key = `${type}/${action}`;
    this.handlers.set(key, handler);
    return () => {
      if (this.handlers.get(key) === handler) this.handlers.delete(key);
    };
  }

  /** Runs an action, checked like a versioned write: refused `gone` (no such object or action),
   * `disabled`, `stale` (changed by someone else since `base`), `unhandled` (no handler), or
   * `invalid` (a submit whose fields do not fit their full schemas, or the handler's refusal).
   * A runner that may not see the object is answered `gone`, as for a missing one.
   * Accepted, its `seq` is the hub's last change once the handler is done, so a handler that
   * removes its own object still reports. */
  run(r: ActionRun): Promise<Outcome> {
    // One run of an object at a time: a run's stale check sees the effects of the runs before it,
    // even when their handlers are async (the first against a version wins).
    const next = (this.runs.get(r.id) ?? Promise.resolve()).then(() => this.runNow(r));
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    this.runs.set(r.id, settled);
    void settled.then(() => {
      if (this.runs.get(r.id) === settled) this.runs.delete(r.id);
    });
    return next;
  }

  private async runNow(r: ActionRun): Promise<Outcome> {
    const object = this.objects.get(r.id);
    if (!object || !this.canSee(r.by, object)) return { accepted: false, refusal: "gone" };
    const action = Object.hasOwn(object.actions, r.action) ? object.actions[r.action] : undefined;
    if (!action) return { accepted: false, refusal: "gone", detail: `no action ${r.action}` };
    if (!action.enabled) return { accepted: false, refusal: "disabled", detail: r.action };
    if (r.base !== undefined) {
      const writer = r.session !== undefined ? `${r.by}#${r.session}` : r.by;
      const by = this.changedByOthers(object, r.base, writer);
      if (by !== undefined) {
        return { accepted: false, refusal: "stale", detail: `changed by ${by} since ${r.base}` };
      }
    }
    const handler = this.handlers.get(`${object.type}/${r.action}`);
    if (!handler) return { accepted: false, refusal: "unhandled", detail: r.action };
    if (action.submit && r.base === undefined && r.requireBase) {
      return { accepted: false, refusal: "stale", detail: "no base version" };
    }
    if (action.submit) {
      const problems = Object.values(object.fields).flatMap((f) => {
        const problem = submitProblem(f.schema, f.value, f.required);
        return problem ? [`${f.name} ${problem}`] : [];
      });
      if (problems.length)
        return { accepted: false, refusal: "invalid", detail: problems.join("; ") };
    }
    const refused = await handler({ hub: this, object, input: r.input ?? {}, by: r.by });
    if (refused) return { accepted: false, ...refused };
    return { accepted: true, seq: this.seq };
  }

  /** Who else (a client id, `?` when forgotten) changed `object` after the version `base`, its
   * writer's own changes aside ("stale": changed by someone else since the writer looked). */
  private changedByOthers(object: ViewObject, base: number, writer: string): string | undefined {
    if (object.version <= base) return undefined;
    // Before what the log knows (the publish, or evicted changes): refused, conservatively.
    if (base < (this.forgotten.get(object.id) ?? object.version)) return "?";
    const other = this.changes.get(object.id)?.find((c) => c.seq > base && c.writer !== writer);
    return other?.writer.split("#")[0];
  }

  private remember(id: string, seq: number, writer: string): void {
    let list = this.changes.get(id);
    if (!list) {
      list = [];
      this.changes.set(id, list);
    }
    list.push({ seq, writer });
    if (list.length > KEEP_CHANGES) {
      const dropped = list.splice(0, list.length - KEEP_CHANGES);
      this.forgotten.set(id, dropped[dropped.length - 1]?.seq ?? seq);
    }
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
