# @statewalker/shared-views

View objects an app publishes, served to every subscriber (a renderer, a CLI, an agent) as A2UI
surfaces through the statewalker A2UI profile. Subscribers never see the objects: one object is one
surface. Decided in statewalker-root's ADRs `ui-objects-and-shared-views` and
`a2ui-profile-the-one-wire`; the terms are in this repository's `GLOSSARY.md`.

Not released yet (`"private": true`).

## Usage

```ts
import { ClientStub, defineViewType, serve, ui, ViewHub, ViewObject } from "@statewalker/shared-views";

class Note extends ViewObject {
  override type = "Note";
  constructor(id: string, text: string) {
    super(id);
    this.data = { text };
  }
}

const NoteType = defineViewType<Note>({
  type: "Note",
  create: (id) => new Note(id, ""),
  a2ui: {
    fields: {},
    data: (note) => ({ text: note.data.text }),
    components: () => [ui.card("root", "text"), ui.text("text", { "@path": "/text" })],
  },
});

const hub = new ViewHub({ Note: NoteType });
const { port1, port2 } = new MessageChannel();
serve(hub, port1);                                 // the server stub, one per connection
const client = new ClientStub("cli-1").connect(port2); // says hello, then receives surfaces
hub.publish(new Note("note", "Hello"));            // createSurface + updateComponents + updateDataModel
hub.remove("note");                                // deleteSurface
```

## Writes

A client writes a field's whole value at its data-model path; the hub checks and orders it, and
answers the writer only:

```ts
const outcome = await client.write("form", "/name", "Zurich");
// → { accepted: true, seq }  or  { accepted: false, refusal, detail }
```

- On the wire a write is `callAgentFunction` of the catalog function `setData` with
  `{ path, value, base? }`, its call id `<session>-<n>`. The answer is `agentFunctionResponse`:
  `{ seq, duplicate? }`, or an error whose `code` is the refusal.
- Every subscriber, the writer included, receives the new value at the field's path and then the
  object's new version at `/meta/version`.
- Refusals: `gone` (no such object, or a surface this connection does not show), `not-writable`
  (the path is not a field's own path), `invalid` (the value does not fit the field's schema, or
  the call is not a `setData` with a path and a value).
- **Drafts**: the last writer wins. A draft holds what is being
  typed, so only the kind of value is checked: the schema's type, any text for a scalar field
  (`48.` in a number field), or null. Ranges, lengths and required properties wait for a submit.
- **Continuous** fields (a map's center and zoom): one value written whole, so it never tears;
  the last writer wins. The hub checks the whole value against the schema (type, required
  properties, ranges); null only where the schema is nullable.
- A2UI 1.0 deletes the key an `updateDataModel` with a null value names, so a field whose value is
  null reads as absent (undefined) on the client: treat null and absent alike.
- The client stub shows its own write at once, as a pending layer over the server's value, until
  the answer arrives. Updates that arrive before the answer are older than the write (one ordered
  connection), so they stay hidden. A refused write drops its layer and is kept in
  `client.refusals`, for that client only. `client.hasPending(surfaceId?, path?)`,
  `client.serverModel(surfaceId)`.
- On a continuous path the client stub keeps one write in flight: a newer write waits behind it
  and goes out when its answer arrives, and a write that replaces the waiting one resolves it at
  once as `{ accepted: true, seq: 0, coalesced: true }` (never sent).
- Within one hub's lifetime, a re-sent call id of a writer session is answered `duplicate` and not
  applied again.

## Continuous binding

`bindSurfaceValue` binds any widget (no DOM needed) to a continuous field of a surface:

```ts
const { binding, dispose } = bindSurfaceValue<MapViewState>(client, "map", "/view", {
  apply: (v) => widget.setView(v),   // shows a value; the widget's events during it are ignored
  equals: (a, b) => sameView(a, b),  // default: equal JSON
  throttleMs: 50,                    // the default
});
widget.on("movestart", () => binding.begin());
widget.on("move", () => binding.move(widget.getView()));
widget.on("moveend", () => binding.end(widget.getView()));
```

- It is fed the value as shown (the server's, with this client's pending writes over it), so the
  client's own writes never come back as a remote change, and applying a value never writes it.
- During a gesture, remote values are deferred. If the gesture wrote, its final value wins: the
  deferred value is dropped, and the final value is written again when it equals the gesture's
  last write but a different remote value arrived after it (so it is later in the hub's order).
  If the gesture wrote nothing, the deferred value is applied.
- Moves are written at most once per `throttleMs` (the trailing one included); `end` writes the
  final value at once. Timing uses `Date.now` and `setTimeout` (fake timers in tests).
- `binding.setFollow(false)` unlinks the widget (a local view, never published);
  `setFollow(true)` jumps back to the shared value. `binding.quiet(fn)` runs other programmatic
  changes of the widget without writing.

## Access

The hub takes an access policy, asked per subscriber (its `hello.clientId`) and per writer (a
write's `by`, the app's own writes included):

```ts
const hub = new ViewHub(types, {
  access: {
    canSee: (clientId, object) => object.id !== "ops-note" || clientId.startsWith("ops"),
    canWrite: (clientId, object, field) => !(clientId.startsWith("agent") && field === "view"),
  },
});
```

- **Default: without a policy (or without one of its checks) every subscriber sees every object
  and may write every field.**
- A hidden object is never sent to that subscriber. A write to it is refused `gone`, the same
  answer as for an object that does not exist (also from `hub.write`).
- A write `canWrite` forbids is refused `not-writable` (also from `hub.write`).
- A field the subscriber may not write is left out of its surface's `sw_views` policies, and each
  component bound to the field's path is marked read-only, so people and agents do not try:
  `metadata.extensions.sw_views.readOnly: true`. A2UI 1.0's basic catalog has no read-only or
  disabled flag (its components are strict), so the mark rides in the extension point every
  component has; renderers show such a component disabled.
- The policy is asked again on each change of an object: an object a change hides is deleted from
  that connection (`deleteSurface`), and one a change shows is opened. What may be written is
  decided when a surface opens; a write is always checked when it arrives.

## Folders

- `objects`: `ViewObject`, `Field`, `Action`, `defineViewType`.
- `hub`: `ViewHub`, which publishes and removes objects and checks and applies writes, in one
  ordered sequence.
- `wire`: the server stub `serve` and the `ClientStub`, over a MessagePort-like `Port`.
- `a2ui`: the profile's constants and frames, the `ui.*` component helpers (their ids are always
  UAX #31 identifiers), and the generic fallback form of an object with no declared view type.
- `bindings`: `ContinuousBinding` and `bindSurfaceValue`, the DOM-free binding of a widget to a
  continuous field.
