// The server stub: serves a hub's objects to one connection as A2UI surfaces, one per object,
// through each object's view type's form (or the generic form).
//
//   hello            → every published object opened
//   hub "published"  → createSurface (with the profile) · updateComponents · updateDataModel "/"
//   hub "removed"    → deleteSurface

import { type A2uiForm, genericFormFor, surfaceDataModel, surfaceMetadata } from "../a2ui/form.js";
import {
  A2UI_VERSION,
  type ClientFrame,
  type ServerFrame,
  VIEWS_CATALOG_ID,
} from "../a2ui/profile.js";
import type { HubEvent, ViewHub } from "../hub/view-hub.js";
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
    send({
      version,
      createSurface: {
        surfaceId,
        catalogId: options.catalogId ?? VIEWS_CATALOG_ID,
        metadata: surfaceMetadata(form, object),
      },
    });
    send({ version, updateComponents: { surfaceId, components: form.components(object) } });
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
      if (object) open(object);
    } else if (event.kind === "removed") {
      close(event.id);
    }
  };

  const offFrames = onFrames(port, (raw) => {
    options.onFrame?.("in", raw);
    const frame = raw as ClientFrame;
    if (frame && typeof frame === "object" && "hello" in frame) {
      offHub?.();
      for (const surfaceId of [...shown]) close(surfaceId);
      for (const object of hub.list()) open(object);
      offHub = hub.subscribe(onEvent);
    }
  });

  return () => {
    offHub?.();
    offFrames();
  };
}
