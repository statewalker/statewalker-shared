import { describe, expect, it } from "vitest";
import { type ActionContext, ViewHub, ViewObject } from "../src/index.js";

/** A form whose submit checks every field's full schema. */
class Place extends ViewObject {
  override type = "Place";
  constructor(id: string) {
    super(id);
    this.addField("name", { type: "string", maxLength: 5 }, "", "draft", { required: true });
    this.addField("note", { type: "string", minLength: 2 }, "");
    this.addField("lat", { type: "number", minimum: -90, maximum: 90 }, "", "draft", {
      required: true,
    });
    this.addField("count", { type: "integer" }, null);
    this.addAction("submit", "Submit", true, { submit: true });
    this.addAction("reset", "Reset");
    this.addAction("off", "Off", false);
  }
}

function started() {
  const hub = new ViewHub();
  const place = hub.publish(new Place("p"));
  const runs: ActionContext[] = [];
  hub.handle("Place", "submit", (ctx) => {
    runs.push(ctx);
    return undefined;
  });
  hub.handle("Place", "off", () => undefined);
  return { hub, place, runs };
}

const fill = (hub: ViewHub, values: Record<string, unknown>) => {
  for (const [field, value] of Object.entries(values))
    hub.write({ id: "p", field, value, by: "a" });
};

describe("ViewHub.run", () => {
  it("runs the handler bound to the object's type and action", async () => {
    const { hub, runs } = started();
    fill(hub, { name: "Bern", lat: "46.9" });
    expect(
      await hub.run({ id: "p", action: "submit", by: "a", base: hub.seq, input: { x: 1 } }),
    ).toEqual({ accepted: true, seq: 3 });
    expect(runs.map((r) => [r.object.id, r.by, r.input])).toEqual([["p", "a", { x: 1 }]]);
  });

  it("a submit enforces each field's full schema: required, ranges, lengths, types", async () => {
    const { hub, runs } = started();
    const refused = async (values: Record<string, unknown>) => {
      fill(hub, values);
      return hub.run({ id: "p", action: "submit", by: "a", base: hub.seq });
    };
    expect(await refused({})).toEqual({
      accepted: false,
      refusal: "invalid",
      detail: "name is required; lat is required",
    });
    expect(await refused({ name: "Zurich!", lat: "48.", note: "x" })).toEqual({
      accepted: false,
      refusal: "invalid",
      detail: "name must be at most 5 characters; note must be at least 2 characters",
    });
    expect(await refused({ name: "Bern", note: "", lat: 120 })).toEqual({
      accepted: false,
      refusal: "invalid",
      detail: "lat must be from -90 to 90",
    });
    expect(await refused({ lat: "north" })).toMatchObject({ detail: "lat must be a number" });
    expect(await refused({ lat: 1, count: 1.5 })).toMatchObject({
      detail: "count must be an integer",
    });
    expect(runs).toEqual([]);
    expect(await refused({ count: "2" })).toMatchObject({ accepted: true });
  });

  it("an action that is not a submit checks nothing", async () => {
    const { hub } = started();
    hub.handle("Place", "reset", () => undefined);
    expect(await hub.run({ id: "p", action: "reset", by: "a", base: 1 })).toMatchObject({
      accepted: true,
    });
  });

  it("refuses gone, disabled, unhandled and stale runs without calling the handler", async () => {
    const { hub, runs } = started();
    fill(hub, { name: "Bern", lat: 1 });
    expect(await hub.run({ id: "nope", action: "submit", by: "a", base: 3 })).toMatchObject({
      accepted: false,
      refusal: "gone",
    });
    expect(await hub.run({ id: "p", action: "nope", by: "a", base: 3 })).toMatchObject({
      accepted: false,
      refusal: "gone",
    });
    expect(await hub.run({ id: "p", action: "off", by: "a", base: 3 })).toMatchObject({
      accepted: false,
      refusal: "disabled",
    });
    expect(await hub.run({ id: "p", action: "reset", by: "a", base: 3 })).toMatchObject({
      accepted: false,
      refusal: "unhandled",
    });
    hub.write({ id: "p", field: "note", value: "hi", by: "b" });
    expect(await hub.run({ id: "p", action: "submit", by: "a", base: 3 })).toMatchObject({
      accepted: false,
      refusal: "stale",
      detail: "changed by b since 3",
    });
    expect(runs).toEqual([]);
  });

  it("stale means changed by someone else: the runner's own drafts since its base do not count", async () => {
    const { hub, runs } = started();
    hub.write({ id: "p", field: "name", value: "Bern", by: "a", session: "s" });
    hub.write({ id: "p", field: "lat", value: 1, by: "a", session: "s" });
    expect(
      await hub.run({ id: "p", action: "submit", by: "a", session: "s", base: 1 }),
    ).toMatchObject({ accepted: true });
    expect(runs.length).toBe(1);
  });

  it("a handler's refusal is the run's outcome; an async handler is awaited", async () => {
    const { hub } = started();
    fill(hub, { name: "Bern", lat: 1 });
    hub.handle("Place", "submit", async () => ({ refusal: "invalid", detail: "no such place" }));
    expect(await hub.run({ id: "p", action: "submit", by: "a", base: hub.seq })).toEqual({
      accepted: false,
      refusal: "invalid",
      detail: "no such place",
    });
  });

  it("a handler that removes its own object still reports its outcome", async () => {
    const { hub } = started();
    fill(hub, { name: "Bern", lat: 1 });
    hub.handle("Place", "submit", ({ object }) => {
      hub.remove(object.id);
      return undefined;
    });
    expect(await hub.run({ id: "p", action: "submit", by: "a", base: 3 })).toEqual({
      accepted: true,
      seq: 4,
    });
    expect(hub.get("p")).toBeUndefined();
  });

  it("handle returns the function that unbinds the handler", async () => {
    const { hub } = started();
    const off = hub.handle("Place", "reset", () => undefined);
    off();
    expect(await hub.run({ id: "p", action: "reset", by: "a", base: 1 })).toMatchObject({
      refusal: "unhandled",
    });
  });
});

describe("ViewHub.run: access and derived writes", () => {
  it("a run on an object its runner may not see is refused gone", async () => {
    const hub = new ViewHub({}, { access: { canSee: (clientId) => clientId !== "b" } });
    hub.publish(new Place("p"));
    hub.handle("Place", "reset", () => undefined);
    expect(await hub.run({ id: "p", action: "reset", by: "b", base: 1 })).toEqual({
      accepted: false,
      refusal: "gone",
    });
    expect(await hub.run({ id: "p", action: "reset", by: "a", base: 1 })).toMatchObject({
      accepted: true,
    });
  });

  it("a field event carries its writer's session", () => {
    const { hub } = started();
    const events: unknown[] = [];
    hub.subscribe((e) => events.push(e));
    hub.write({ id: "p", field: "name", value: "Bern", by: "a", session: "s" });
    expect(events).toEqual([
      { seq: 2, kind: "field", id: "p", field: "name", value: "Bern", by: "a", session: "s" },
    ]);
  });

  it("a write derived from a writer's write (its cause) counts as that writer's own change", async () => {
    const run = async (derive: (e: { by: string; session?: string }) => object) => {
      const { hub, runs } = started();
      hub.subscribe((e) => {
        if (e.kind === "field" && e.field === "lat") {
          hub.write({ id: "p", field: "note", value: "derived", by: "app", ...derive(e) });
        }
      });
      hub.write({ id: "p", field: "name", value: "Bern", by: "a", session: "s" });
      hub.write({ id: "p", field: "lat", value: 1, by: "a", session: "s" });
      const outcome = await hub.run({ id: "p", action: "submit", by: "a", session: "s", base: 1 });
      return { outcome, runs };
    };
    const caused = await run((e) => ({ cause: { by: e.by, session: e.session } }));
    expect(caused.outcome).toMatchObject({ accepted: true });
    const uncaused = await run(() => ({}));
    expect(uncaused.outcome).toMatchObject({
      accepted: false,
      refusal: "stale",
      detail: "changed by app since 1",
    });
  });
});
