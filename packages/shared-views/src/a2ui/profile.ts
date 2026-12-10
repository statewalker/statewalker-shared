// The statewalker A2UI profile: A2UI 1.0 messages plus the one `hello` frame, profile content
// riding in A2UI's own extension points.
//
//   server → client  createSurface · updateComponents · updateDataModel · deleteSurface
//                    agentFunctionResponse (to the writer only)
//   client → server  hello (first) · callAgentFunction setData

import type { Refusal } from "../hub/view-hub.js";
import type { FieldPolicy, Json } from "../objects/view-object.js";

export const A2UI_VERSION = "1.0" as const;
/** The catalog the surfaces name. */
export const VIEWS_CATALOG_ID = "https://statewalker.dev/a2ui/views/v1/catalog.json";
/** The profile's key in A2UI `metadata.extensions` (a UAX #31 identifier). */
export const PROFILE_KEY = "sw_views";
/** Where a surface's data model holds its object's version. */
export const VERSION_PATH = "/meta/version";
/** The catalog function a client writes a field with, through `callAgentFunction`. */
export const SET_DATA = "setData";

/** `setData`'s args: the whole value of the field at `path`. */
export interface SetDataArgs {
  path: string;
  value: unknown;
  /** The object version the writer saw, read at the profile's `versionPath` (versioned fields). */
  base?: number;
}

/** `agentFunctionResponse.value` of an applied write: its number in the hub's sequence, and
 * whether it had been applied before (a re-sent call id). A refused write is answered with
 * `error: { code: <Refusal>, message }` instead. */
export interface WriteAck {
  seq: number;
  duplicate?: boolean;
}

/** A call id `<session>-<n>`: the writer's session, and its increasing number in it. */
export function parseCallId(callId: string): { session: string; n: number } | undefined {
  const m = /^(.+)-(\d+)$/.exec(callId);
  return m?.[1] && m[2] ? { session: m[1], n: Number(m[2]) } : undefined;
}

/** A data binding: the value at `path` in the surface's data model. */
export interface Binding {
  "@path": string;
}

export const bind = (path: string): Binding => ({ "@path": path });

/** A function call in a component's property (`formatString`, a check). */
export interface FunctionCall {
  "@call": string;
  args?: Json;
}

/** An A2UI 1.0 component. */
export interface A2uiComponent {
  id: string;
  component: string;
  [property: string]: unknown;
}

/** `createSurface.metadata.extensions.sw_views` */
export interface SurfaceProfile {
  /** Each writable data path's field policy; a path not listed is not writable. */
  policies: Record<string, FieldPolicy>;
  /** Where the object's version is in the data model. */
  versionPath: string;
}

export type ServerFrame =
  | {
      version: typeof A2UI_VERSION;
      createSurface: {
        surfaceId: string;
        catalogId: string;
        metadata?: { extensions?: Json };
      };
    }
  | {
      version: typeof A2UI_VERSION;
      updateComponents: { surfaceId: string; components: A2uiComponent[] };
    }
  | {
      version: typeof A2UI_VERSION;
      updateDataModel: { surfaceId: string; path?: string; value?: unknown };
    }
  | { version: typeof A2UI_VERSION; deleteSurface: { surfaceId: string } }
  | {
      version: typeof A2UI_VERSION;
      agentFunctionResponse:
        | { functionCallId: string; value: WriteAck }
        | { functionCallId: string; error: { code: Refusal; message: string } };
    };

/** The one frame A2UI 1.0 lacks, a client's first: who connects, which surfaces it still shows,
 * and the catalogs it renders. */
export interface Hello {
  hello: { clientId: string; knownSurfaces: string[]; supportedCatalogIds: string[] };
}

/** A client's call of a catalog function (`setData`) on a surface. */
export interface CallAgentFunction {
  version: typeof A2UI_VERSION;
  callAgentFunction: {
    surfaceId: string;
    functionCallId: string;
    callFunction: { "@call": string; args?: Json };
  };
}

export type ClientFrame = Hello | CallAgentFunction;
