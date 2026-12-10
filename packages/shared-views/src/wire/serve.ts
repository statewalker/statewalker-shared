// The server stub: serves a hub's objects to one connection as A2UI surfaces, one per object,
// through each object's view type's form (or the generic form).
//
//   hello            → every published object the client sees (`hub.canSee`) opened
//   hub "published"  → createSurface (with the profile) · updateComponents · updateDataModel "/"
//   hub "field"      → updateDataModel at the field's path, then at /meta/version; or, when the
//                      change hides the object from this client, deleteSurface (and when it
//                      shows it, the surface opened)
//   hub "removed"    → deleteSurface
//   callAgentFunction setData → hub.write → agentFunctionResponse (to this connection only)
//
// Access, per connection (its `hello.clientId`): a hidden object is never sent; the fields the
// client may not write (`hub.canWrite`) are left out of its profile's policies and their
// components are marked read-only. Both are decided when the surface opens.

import {
  type A2uiForm,
  fieldAt,
  genericFormFor,
  markReadOnly,
  pathOf,
  surfaceDataModel,
  surfaceMetadata,
} from "../a2ui/form.js";
import {
  A2UI_VERSION,
  type CallAgentFunction,
  type ClientFrame,
  parseCallId,
  SET_DATA,
  type ServerFrame,
  VERSION_PATH,
  VIEWS_CATALOG_ID,
} from "../a2ui/profile.js";
import type { HubEvent, Outcome, ViewHub } from "../hub/view-hub.js";
import type { ViewObject } from "../objects/view-object.js";
import { onFrames, type Port } from "./port.js";

export interface ServeOptions {
  /** The catalog the surfaces name (default: `VIEWS_CATALOG_ID`). */
  catalogId?: string;
  /** Every frame in and out of this connection (for logs). */
  onFrame?(direction: "in" | "out", frame: unknown): void;
}

/** Serves `hub` over `port`, from the client's `hello` on; returns the function that stops. */
export function serve(hub: ViewHub, port: Port, options: ServeOptions = {}): () => void {
  const version = A2UI_VERSION;
  /** The surfaces this connection shows. */
  const shown = new Set<string>();
  /** Who is connected, from its `hello`. */
  let clientId = "";
  let offHub: (() => void) | undefined;

  const send = (frame: ServerFrame) => {
    options.onFrame?.("out", frame);
    port.postMessage(JSON.stringify(frame));
  };

  const formOf = (object: ViewObject): A2uiForm =>
    hub.types[object.type]?.a2ui ?? genericFormFor(object);

  const open = (object: ViewObject) => {
    const form = formOf(object);
    const surfaceId = object.id;
    shown.add(surfaceId);
    const writable = (field: string) => hub.canWrite(clientId, object, field);
    const readOnly = new Set(
      Object.entries(form.fields)
        .filter(([, field]) => !writable(field))
        .map(([path]) => path),
    );
    send({
      version,
      createSurface: {
        surfaceId,
        catalogId: options.catalogId ?? VIEWS_CATALOG_ID,
        metadata: surfaceMetadata(form, object, writable),
      },
    });
    const components = markReadOnly(form.components(object), readOnly);
    send({ version, updateComponents: { surfaceId, components } });
    send({
      version,
      updateDataModel: { surfaceId, path: "/", value: surfaceDataModel(form, object) },
    });
  };

  const close = (surfaceId: string) => {
    if (shown.delete(surfaceId)) send({ version, deleteSurface: { surfaceId } });
  };

  const onEvent = (event: HubEvent) => {
    if (event.kind === "published") {
      const object = hub.get(event.id);
      if (object && hub.canSee(clientId, object)) open(object);
    } else if (event.kind === "field") {
      const object = hub.get(event.id);
      if (!object) return;
      // The change may hide the object from this client, or show it.
      const visible = hub.canSee(clientId, object);
      if (!visible) return close(event.id);
      if (!shown.has(event.id)) return open(object);
      const surfaceId = event.id;
      const path = pathOf(formOf(object), event.field);
      if (path) send({ version, updateDataModel: { surfaceId, path, value: event.value } });
      // The write's own number: by delivery time, a derived write may have moved the version on.
      send({ version, updateDataModel: { surfaceId, path: VERSION_PATH, value: event.seq } });
    } else if (event.kind === "removed") {
      close(event.id);
    }
  };

  const respond = (functionCallId: string, outcome: Outcome) =>
    send({
      version,
      agentFunctionResponse: outcome.accepted
        ? {
            functionCallId,
            value: { seq: outcome.seq, ...(outcome.duplicate ? { duplicate: true } : {}) },
          }
        : {
            functionCallId,
            error: { code: outcome.refusal, message: outcome.detail ?? outcome.refusal },
          },
    });

  /** A `setData` call: the hub checks and orders it; the answer goes to this connection only,
   * after the updates the write caused. */
  const call = ({ callAgentFunction: c }: CallAgentFunction) => {
    const id = c.functionCallId;
    const fn = (c.callFunction ?? {}) as { "@call"?: string; call?: string; args?: unknown };
    const name = fn["@call"] ?? fn.call;
    const args = (fn.args ?? {}) as Partial<Record<string, unknown>>;
    const object = hub.get(c.surfaceId);
    if (name !== SET_DATA || typeof args.path !== "string" || !("value" in args)) {
      const detail = name === SET_DATA ? "setData needs a path and a value" : `no function ${name}`;
      return respond(id, { accepted: false, refusal: "invalid", detail });
    }
    if (!object || !shown.has(c.surfaceId) || !hub.canSee(clientId, object))
      return respond(id, { accepted: false, refusal: "gone" });
    const field = fieldAt(formOf(object), args.path);
    if (!field) {
      return respond(id, { accepted: false, refusal: "not-writable", detail: args.path });
    }
    const callId = parseCallId(id);
    const before = hub.seq;
    let outcome: Outcome;
    try {
      outcome = hub.write({
        id: c.surfaceId,
        field,
        value: args.value,
        by: clientId,
        ...(callId ? { session: callId.session, writeId: callId.n } : {}),
        ...(typeof args.base === "number" ? { base: args.base } : {}),
      });
    } catch (error) {
      // A hub listener threw after the write was applied (as its number `before + 1`): the
      // writer is still answered.
      if (hub.seq > before) respond(id, { accepted: true, seq: before + 1 });
      throw error;
    }
    respond(id, outcome);
  };

  const offFrames = onFrames(port, (raw) => {
    options.onFrame?.("in", raw);
    const frame = raw as ClientFrame;
    if (!frame || typeof frame !== "object") return;
    if ("callAgentFunction" in frame) return call(frame);
    if ("hello" in frame) {
      clientId = frame.hello.clientId;
      offHub?.();
      for (const surfaceId of [...shown]) close(surfaceId);
      for (const object of hub.list()) if (hub.canSee(clientId, object)) open(object);
      offHub = hub.subscribe(onEvent);
    }
  });

  return () => {
    offHub?.();
    offFrames();
  };
}
