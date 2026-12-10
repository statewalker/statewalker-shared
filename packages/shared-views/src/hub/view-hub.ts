import type { ViewObject } from "../objects/view-object.js";
import type { ViewTypes } from "../objects/view-type.js";

/** A change of the hub, numbered by its one sequence. */
export type HubEvent =
  | { seq: number; kind: "published"; id: string }
  | { seq: number; kind: "removed"; id: string };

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
