// The client stub: a subscriber's side of the A2UI profile. It keeps each surface's components,
// data model and profile itself (no A2UI library), and says `hello` first on each connection.

import { Notifier } from "@statewalker/shared-baseclass";
import { deletePath, setPath } from "../a2ui/paths.js";
import {
  type A2uiComponent,
  type ClientFrame,
  PROFILE_KEY,
  type ServerFrame,
  type SurfaceProfile,
  VIEWS_CATALOG_ID,
} from "../a2ui/profile.js";
import type { Json } from "../objects/view-object.js";
import { onFrames, type Port } from "./port.js";

/** A surface as the client stub holds it. */
export interface ClientSurface {
  readonly id: string;
  readonly catalogId: string;
  /** The components, in the order they first arrived. */
  readonly components: readonly A2uiComponent[];
  readonly dataModel: Json;
  /** The profile from `createSurface.metadata.extensions.sw_views`. */
  readonly profile?: SurfaceProfile;
}

export type ClientChange = "created" | "components" | "data" | "deleted";

export interface ClientStubOptions {
  /** The catalogs this subscriber renders (default: `[VIEWS_CATALOG_ID]`). */
  supportedCatalogIds?: string[];
}

interface Surface {
  catalogId: string;
  components: Map<string, A2uiComponent>;
  dataModel: Json;
  profile?: SurfaceProfile;
}

export class ClientStub {
  private readonly surfaces = new Map<string, Surface>();
  private readonly changes = new Notifier<{ surfaceId: string; change: ClientChange }>();
  private readonly frames = new Notifier<{ direction: "in" | "out"; frame: unknown }>();
  private readonly supportedCatalogIds: string[];
  private port?: Port;
  private offFrames?: () => void;

  constructor(
    readonly clientId: string,
    options: ClientStubOptions = {},
  ) {
    this.supportedCatalogIds = options.supportedCatalogIds ?? [VIEWS_CATALOG_ID];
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
      dataModel: s.dataModel,
      ...(s.profile ? { profile: s.profile } : {}),
    };
  }

  /** A surface's data model (empty for an unknown surface). */
  model(surfaceId: string): Json {
    return this.surfaces.get(surfaceId)?.dataModel ?? {};
  }

  /** Called after each change of a surface; returns the unsubscriber. */
  onChange(listener: (surfaceId: string, change: ClientChange) => void): () => void {
    return this.changes.add(({ surfaceId, change }) => listener(surfaceId, change));
  }

  /** Called with every frame in and out (for logs and inspectors); returns the unsubscriber. */
  onFrame(listener: (direction: "in" | "out", frame: unknown) => void): () => void {
    return this.frames.add(({ direction, frame }) => listener(direction, frame));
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
      // A2UI 1.0: a null (or absent) value deletes the key at the path.
      const isRoot = path.split("/").every((p) => !p);
      if (isRoot) s.dataModel = setPath(s.dataModel, "/", value);
      else if (value === null || value === undefined) deletePath(s.dataModel, path);
      else s.dataModel = setPath(s.dataModel, path, value);
      this.changed(surfaceId, "data");
    } else if ("deleteSurface" in frame) {
      const { surfaceId } = frame.deleteSurface;
      if (this.surfaces.delete(surfaceId)) this.changed(surfaceId, "deleted");
    }
  }

  private changed(surfaceId: string, change: ClientChange): void {
    this.changes.notify({ surfaceId, change });
  }
}
