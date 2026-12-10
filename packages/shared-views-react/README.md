# @statewalker/shared-views-react

A React renderer of the surfaces a `@statewalker/shared-views` client stub shows, on
`@a2ui/web_core` 1.0 (the v1_0 `MessageProcessor` and `NodeResolver`), with a component registry
apps extend. Decided in statewalker-root's ADRs `ui-objects-and-shared-views` and
`a2ui-profile-the-one-wire`; the terms are in this repository's `GLOSSARY.md`.

Not released yet (`"private": true`).

## Usage

```tsx
import { ClientStub } from "@statewalker/shared-views";
import { type ComponentProps, createRegistry, bindable, ViewsSurfaces } from "@statewalker/shared-views-react";

const client = new ClientStub("me").connect(port);

function Gauge({ props, write, readOnly }: ComponentProps) {
  const level = Number(props.value ?? 0);
  return <button disabled={readOnly} onClick={() => write("value", level + 1)}>{level}</button>;
}

const registry = createRegistry().registerComponent("Gauge", Gauge, {
  type: "object",
  properties: { component: { const: "Gauge" }, value: bindable({ type: "number" }) },
  required: ["component", "value"],
});

<ViewsSurfaces client={client} registry={registry} />;
// or: <ViewsSurfaces client={client} components={{ Gauge: { render: Gauge, schema } }} />
```

## How it works

- `SurfaceMirror` feeds the client stub's surfaces to a web_core `MessageProcessor`: their
  components, their profile (as `createSurface` metadata) and their data model as shown (the
  server's, with this client's pending writes and running actions over it), the data as the
  smallest set of `updateDataModel` changes. The stub stays the source of truth.
- Edits never use web_core's two-way binding (it writes only locally): a component's `write(prop,
  value)` sends the value of the bound path through `ClientStub.write`, which shows it at once,
  pending, and settles it with the hub's answer.
- A component bound to a field this subscriber may not write
  (`metadata.extensions.sw_views.readOnly`) gets `readOnly: true`; the basic TextField,
  ChoicePicker and CheckBox render disabled and their `write` does nothing.
- A ChoicePicker's value is a list of strings, as A2UI 1.0 holds a choice: radio buttons write a
  list of one (`mutuallyExclusive`, the default), checkboxes the whole list
  (`multipleSelection`). A CheckBox writes a boolean.
- A Button runs its event through web_core, which resolves the event's context (the version
  shown, as `base`), and the mirror hands it to `ClientStub.run`. The run shows busy while out;
  a failed run, or one interrupted by a reconnection (its outcome unknown), shows next to the
  button, to its runner only. A refused write shows on its surface, to its writer only, until a
  later write there through the mirror (`SurfaceMirror.write`, what components' `write` does) is
  accepted, or it is dismissed.
- Validation is web_core's strict one, except that a component type the catalog lacks is
  accepted: it renders a visible fallback ("Unsupported component: <type>"), as does a type with
  no registered React component. A type outside A2UI's basic catalog needs its JSON schema in the
  registry so that web_core resolves its bindings.
- The registry is read once, when a mirror is created: register an app's components before
  rendering.

## API

- `ViewsSurfaces` — every surface of a client stub (or of a given `mirror`), in arrival order.
- `ViewsSurface` — one surface of a mirror.
- `useSurfaceMirror(client, { registry, components })` — a mirror for a component's lifetime.
- `SurfaceMirror` — the client stub's surfaces in web_core (`errors`: what web_core refused).
- `ComponentRegistry`, `createRegistry(extra)`, `basicComponents` — the components by type;
  `registerComponent(type, component, schema?)`, `register(catalog)`, `extend(catalog)`.
- `ComponentProps` — what a registered component gets: resolved `props`, `node`, `client`,
  `surfaceId`, `hints` (`sw_views` metadata), `readOnly`, `pathOf(prop)`, `write(prop, value)`.
- `A2uiNode`, `childNodes`, `Fallback`, `useSignal`, `useClientChanges`, `useOutcomes` — for an app's
  containers and widgets.
- `viewsCatalog(extra)`, `bindable(schema)`, `BASIC_COMPONENTS` — the web_core catalog.

## Related

- `@statewalker/shared-views` — view objects, the hub, the A2UI profile and the client stub.
