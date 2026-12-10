// The client stub: a subscriber's side of the A2UI profile. It keeps each surface's components,
// data model and profile itself (no A2UI library), and says `hello` first on each connection.
//
// Writes: a value written here is shown at once and sent as `callAgentFunction` `setData`; it
// stays pending, laid over the server's value, until its `agentFunctionResponse` arrives. The
// server answers on the same ordered connection, so every update that arrives before the answer
// is older than the write (a stale echo for this client) and stays hidden under the layer; after
// it, the server's value shows (this write's, or a later writer's). A refused write drops its
// layer and is recorded in `refusals`, for this client only.
//
// Continuous fields (by the surface's profile): one write per path is in flight. A newer write
// waits behind it and is sent when its answer arrives; a write that replaces the waiting one
// resolves the replaced one at once as `coalesced` (it is never sent).

import { Notifier } from "@statewalker/shared-baseclass";
import { deletePath, pathParts, setPath } from "../a2ui/paths.js";
import {
  A2UI_VERSION,
  type A2uiComponent,
  type ClientFrame,
  PROFILE_KEY,
  SET_DATA,
  type ServerFrame,
  type SurfaceProfile,
  VIEWS_CATALOG_ID,
  type WriteAck,
} from "../a2ui/profile.js";
import type { Refusal } from "../hub/view-hub.js";
import type { Json } from "../objects/view-object.js";
import { onFrames, type Port } from "./port.js";

/** A surface as the client stub holds it. */
export interface ClientSurface {
  readonly id: string;
  readonly catalogId: string;
  /** The components, in the order they first arrived. */
  readonly components: readonly A2uiComponent[];
  /** The data model as shown here: the server's, this client's pending writes over it. */
  readonly dataModel: Json;
  /** The profile from `createSurface.metadata.extensions.sw_views`. */
  readonly profile?: SurfaceProfile;
}

/** `refusal`: one of this client's writes was refused (see `refusals`). */
export type ClientChange = "created" | "components" | "data" | "refusal" | "deleted";

export interface ClientStubOptions {
  /** The catalogs this subscriber renders (default: `[VIEWS_CATALOG_ID]`). */
  supportedCatalogIds?: string[];
  /** Names this stub's writes in their call ids `<session>-<n>` (default: a random name). */
  session?: string;
}

/** A write's answer: applied as the hub's change `seq`, or refused. `coalesced`: a continuous
 * write replaced by a newer one of this client before it was sent (never sent; `seq` is 0). */
export type WriteOutcome =
  | ({ accepted: true; coalesced?: true } & WriteAck)
  | { accepted: false; refusal: Refusal; detail: string };

/** One of this client's writes the server refused. */
export interface WriteRefusal {
  surfaceId: string;
  path: string;
  value: unknown;
  refusal: Refusal;
  detail: string;
}

/** How many refusals `refusals` keeps (the latest). */
const KEEP_REFUSALS = 20;

interface Surface {
  catalogId: string;
  components: Map<string, A2uiComponent>;
  /** As the server last sent it. */
  dataModel: Json;
  /** As shown: computed when read, dropped on every change. */
  shown?: Json;
  profile?: SurfaceProfile;
}

interface Pending {
  surfaceId: string;
  path: string;
  value: unknown;
  /** The object version the writer saw (sent as `setData`'s `base`). */
  base?: number;
  /** Its call id, given when it is sent (a continuous write waiting behind another has none). */
  callId?: string;
  resolve(outcome: WriteOutcome): void;
}

export class ClientStub {
  private readonly surfaces = new Map<string, Surface>();
  private readonly changes = new Notifier<{ surfaceId: string; change: ClientChange }>();
  private readonly frames = new Notifier<{ direction: "in" | "out"; frame: unknown }>();
  private readonly supportedCatalogIds: string[];
  /** This client's writes still waiting for their answer, in the order they were sent. */
  private pending: Pending[] = [];
  private nextWrite = 1;
  /** The writes the server refused (the latest last, at most 20). */
  readonly refusals: WriteRefusal[] = [];
  /** Names this stub's writes: call ids are `<session>-<n>`. */
  readonly session: string;
  private port?: Port;
  private offFrames?: () => void;

  constructor(
    readonly clientId: string,
    options: ClientStubOptions = {},
  ) {
    this.supportedCatalogIds = options.supportedCatalogIds ?? [VIEWS_CATALOG_ID];
    this.session = options.session ?? Math.random().toString(36).slice(2, 10);
  }

  /** Connects over `port` (leaving any earlier one) and says `hello`. */
  connect(port: Port): this {
    this.close();
    this.port = port;
    this.offFrames = onFrames(port, (frame) => this.receive(frame as ServerFrame));
    this.send({
      hello: {
        clientId: this.clientId,
        knownSurfaces: this.surfaceIds(),
        supportedCatalogIds: [...this.supportedCatalogIds],
      },
    });
    return this;
  }

  /** Stops listening to the port; the surfaces stay as they are. */
  close(): void {
    this.offFrames?.();
    this.offFrames = undefined;
    this.port = undefined;
  }

  surfaceIds(): string[] {
    return [...this.surfaces.keys()];
  }

  surface(surfaceId: string): ClientSurface | undefined {
    const s = this.surfaces.get(surfaceId);
    if (!s) return undefined;
    return {
      id: surfaceId,
      catalogId: s.catalogId,
      components: [...s.components.values()],
      dataModel: this.shown(surfaceId, s),
      ...(s.profile ? { profile: s.profile } : {}),
    };
  }

  /** A surface's data model as shown here: the server's, with this client's pending writes over
   * it (empty for an unknown surface). */
  model(surfaceId: string): Json {
    const s = this.surfaces.get(surfaceId);
    return s ? this.shown(surfaceId, s) : {};
  }

  /** A surface's data model as the server last sent it (empty for an unknown surface). */
  serverModel(surfaceId: string): Json {
    return this.surfaces.get(surfaceId)?.dataModel ?? {};
  }

  /** Whether a write is waiting for its answer (on a surface; at, above or below a path). */
  hasPending(surfaceId?: string, path?: string): boolean {
    return this.pending.some(
      (p) =>
        (surfaceId === undefined || p.surfaceId === surfaceId) &&
        (path === undefined || overlaps(p.path, path)),
    );
  }

  /** Writes the whole value at `path` (a field's path): shown here at once, sent to the server as
   * `setData`; resolves with the server's answer. */
  write(surfaceId: string, path: string, value: unknown): Promise<WriteOutcome> {
    return new Promise((resolve) => {
      const p: Pending = { surfaceId, path, value: structuredClone(value), resolve };
      if (this.isContinuous(surfaceId, path)) {
        const same = this.pending.filter((x) => x.surfaceId === surfaceId && x.path === path);
        const waiting = same.find((x) => x.callId === undefined);
        if (waiting) {
          // The newest value replaces the one waiting behind the write in flight.
          this.pending = this.pending.filter((x) => x !== waiting);
          waiting.resolve({ accepted: true, seq: 0, coalesced: true });
        }
        this.pending.push(p);
        if (same.length === 0) this.sendWrite(p);
      } else {
        this.pending.push(p);
        this.sendWrite(p);
      }
      this.dataChanged(surfaceId);
    });
  }

  /** Called after each change of a surface; returns the unsubscriber. */
  onChange(listener: (surfaceId: string, change: ClientChange) => void): () => void {
    return this.changes.add(({ surfaceId, change }) => listener(surfaceId, change));
  }

  /** Called with every frame in and out (for logs and inspectors); returns the unsubscriber. */
  onFrame(listener: (direction: "in" | "out", frame: unknown) => void): () => void {
    return this.frames.add(({ direction, frame }) => listener(direction, frame));
  }

  /** Whether the surface's profile makes `path` a continuous field's path. */
  private isContinuous(surfaceId: string, path: string): boolean {
    const policies = this.surfaces.get(surfaceId)?.profile?.policies ?? {};
    const norm = `/${pathParts(path).join("/")}`;
    return Object.hasOwn(policies, norm) && policies[norm] === "continuous";
  }

  private sendWrite(p: Pending): void {
    p.callId = `${this.session}-${this.nextWrite++}`;
    this.send({
      version: A2UI_VERSION,
      callAgentFunction: {
        surfaceId: p.surfaceId,
        functionCallId: p.callId,
        callFunction: {
          "@call": SET_DATA,
          args: { path: p.path, value: p.value, ...(p.base !== undefined ? { base: p.base } : {}) },
        },
      },
    });
  }

  /** Settles a pending write with its answer, dropping its layer. */
  private settle(p: Pending, outcome: WriteOutcome): void {
    this.pending = this.pending.filter((x) => x !== p);
    const s = this.surfaces.get(p.surfaceId);
    if (s) s.shown = undefined;
    if (!outcome.accepted) {
      const { surfaceId, path, value } = p;
      this.refusals.push({
        surfaceId,
        path,
        value,
        refusal: outcome.refusal,
        detail: outcome.detail,
      });
      if (this.refusals.length > KEEP_REFUSALS) this.refusals.shift();
    }
    p.resolve(outcome);
    if (!outcome.accepted) this.changed(p.surfaceId, "refusal");
  }

  /** The surface's model as shown: the server's, each pending write laid over it in order. */
  private shown(surfaceId: string, s: Surface): Json {
    if (s.shown) return s.shown;
    let model = s.dataModel;
    const layers = this.pending.filter((p) => p.surfaceId === surfaceId);
    if (layers.length) {
      model = structuredClone(model);
      for (const { path, value } of layers) model = applyUpdate(model, path, value);
    }
    s.shown = model;
    return model;
  }

  private dataChanged(surfaceId: string): void {
    const s = this.surfaces.get(surfaceId);
    if (!s) return;
    s.shown = undefined;
    this.changed(surfaceId, "data");
  }

  private send(frame: ClientFrame): void {
    this.frames.notify({ direction: "out", frame });
    this.port?.postMessage(JSON.stringify(frame));
  }

  private receive(frame: ServerFrame): void {
    if (!frame || typeof frame !== "object") return;
    this.frames.notify({ direction: "in", frame });
    if ("createSurface" in frame) {
      const { surfaceId, catalogId, metadata } = frame.createSurface;
      const profile = metadata?.extensions?.[PROFILE_KEY] as SurfaceProfile | undefined;
      this.surfaces.set(surfaceId, {
        catalogId,
        components: new Map(),
        dataModel: {},
        ...(profile ? { profile } : {}),
      });
      this.changed(surfaceId, "created");
    } else if ("updateComponents" in frame) {
      const { surfaceId, components } = frame.updateComponents;
      const s = this.surfaces.get(surfaceId);
      if (!s) return;
      for (const component of components) s.components.set(component.id, component);
      this.changed(surfaceId, "components");
    } else if ("updateDataModel" in frame) {
      const { surfaceId, path = "/", value } = frame.updateDataModel;
      const s = this.surfaces.get(surfaceId);
      if (!s) return;
      s.dataModel = applyUpdate(s.dataModel, path, value);
      this.dataChanged(surfaceId);
    } else if ("deleteSurface" in frame) {
      const { surfaceId } = frame.deleteSurface;
      // Writes still waiting on a deleted surface are refused here: the server, which removed
      // the object before it received them, answers `gone`.
      for (const p of this.pending.filter((x) => x.surfaceId === surfaceId)) {
        this.settle(p, { accepted: false, refusal: "gone", detail: "surface deleted" });
      }
      if (this.surfaces.delete(surfaceId)) this.changed(surfaceId, "deleted");
    } else if ("agentFunctionResponse" in frame) {
      const response = frame.agentFunctionResponse;
      const p = this.pending.find((x) => x.callId === response.functionCallId);
      if (!p) return;
      this.settle(
        p,
        "error" in response
          ? { accepted: false, refusal: response.error.code, detail: response.error.message }
          : { accepted: true, ...response.value },
      );
      // A continuous write waiting behind this one goes out now.
      const waiting = this.pending.find(
        (x) => x.surfaceId === p.surfaceId && x.path === p.path && x.callId === undefined,
      );
      if (waiting) this.sendWrite(waiting);
      this.dataChanged(p.surfaceId);
    }
  }

  private changed(surfaceId: string, change: ClientChange): void {
    this.changes.notify({ surfaceId, change });
  }
}

/** `model` with `value` at `path`, as A2UI 1.0 updates it: the root path replaces the whole
 * model, a null (or absent) value deletes the key at the path. */
function applyUpdate(model: Json, path: string, value: unknown): Json {
  const isRoot = path.split("/").every((p) => !p);
  if (isRoot) return setPath(model, "/", value);
  if (value === null || value === undefined) deletePath(model, path);
  else setPath(model, path, value);
  return model;
}

/** `a` is at, above or below `b`. */
function overlaps(a: string, b: string): boolean {
  const x = `/${pathParts(a).join("/")}`;
  const y = `/${pathParts(b).join("/")}`;
  return x === "/" || y === "/" || x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}
