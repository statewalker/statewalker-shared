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

## Folders

- `objects`: `ViewObject`, `Field`, `Action`, `defineViewType`.
- `hub`: `ViewHub`, which publishes and removes objects in one ordered sequence.
- `wire`: the server stub `serve` and the `ClientStub`, over a MessagePort-like `Port`.
- `a2ui`: the profile's constants and frames, the `ui.*` component helpers (their ids are always
  UAX #31 identifiers), and the generic fallback form of an object with no declared view type.
