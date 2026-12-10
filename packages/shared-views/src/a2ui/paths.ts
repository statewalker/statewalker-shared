// Data-model paths: "/a/b"; "/" or "" is the whole model.

import type { Json } from "../objects/view-object.js";

export const pathParts = (path: string): string[] => path.split("/").filter(Boolean);

export function getPath(model: unknown, path: string): unknown {
  let cur = model;
  for (const p of pathParts(path)) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Json)[p];
  }
  return cur;
}

/** Sets `value` at `path` in `model`, in place, creating the objects on the way; the root path
 * replaces the whole model, which is returned. */
export function setPath(model: Json, path: string, value: unknown): Json {
  const ps = pathParts(path);
  const last = ps.pop();
  if (last === undefined) return structuredClone((value ?? {}) as Json);
  let cur = model;
  for (const p of ps) {
    if (cur[p] === null || typeof cur[p] !== "object") cur[p] = {};
    cur = cur[p] as Json;
  }
  cur[last] = structuredClone(value);
  return model;
}

/** Deletes the value at `path` (not the root) in `model`, in place. */
export function deletePath(model: Json, path: string): void {
  const ps = pathParts(path);
  const last = ps.pop();
  const parent = getPath(model, `/${ps.join("/")}`);
  if (last !== undefined && parent !== null && typeof parent === "object") {
    delete (parent as Json)[last];
  }
}
