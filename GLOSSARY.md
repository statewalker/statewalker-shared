# statewalker-shared

Terms of the shared libraries. Ecosystem-wide terms live in statewalker-root's `GLOSSARY.md`.

## Views (`@statewalker/shared-views`)

The UI layer every app shares, whatever it runs on: decided in statewalker-root's ADRs
`ui-objects-and-shared-views` and `a2ui-profile-the-one-wire`. It depends on no engine, platform or
renderer.

**View object**:
A reactive, serializable data object an app publishes to show data and take input: its fields, its
actions and an id and a version. Server-side only: subscribers never see it, only its surface.
_Avoid_: UI object (in code), model, form (for the object), observed object

**View type**:
The name of a kind of view object, declared as data with `defineViewType`: how to create the
object, and its A2UI form (the components it renders as, which data paths map to which fields,
which A2UI events run which actions).
_Avoid_: view class, component type, widget type

**Field**:
A value of a view object that subscribers may write, with the JSON Schema of the values it accepts,
who may write it, and its policy.
_Avoid_: input, property (for a writable value)

**Field policy**:
How a field settles concurrent writes: **draft** (the last writer wins, nothing checked until a
submit), **versioned** (the first write against the version it saw wins), or **continuous** (one
atomic value such as a map's center and zoom, ordered by the hub, applied at once by its writer,
echoes ignored, remote updates held back during a gesture).
_Avoid_: merge mode, conflict strategy

**Action**:
A named act on a view object (a button, a menu item, a command) with a label, whether it is
enabled, and its status; running it is checked like a versioned write.
_Avoid_: intent, command (for a view object's act), handler

**Draft**:
The values of a form's fields while people fill them in, shared by every subscriber and kept in the
snapshot.
_Avoid_: pending input, form state

**Hub**:
The authority over a set of published view objects: it publishes and removes them, checks every
write and action, orders them, broadcasts the result and sends a refusal only to its writer.
_Avoid_: store, server, registry (for the authority)

**Snapshot**:
A hub as one JSON string (`hub.serialize()`): its view objects with their drafts, its sequence and
its change log, under a format version. Restoring it rebuilds the objects with the app's view
types; subscribers reconnect as late subscribers.
_Avoid_: dump, backup, state file

**Change log**:
The hub's bounded record of its last changes (15 minutes or 1000 entries, whichever is reached
first), kept in the snapshot: who changed which object, for the stale check, and each writer
session's last write id, for duplicate re-sends. A base older than the log is refused `stale`.
_Avoid_: history, journal, write-id map

**Stub**:
What carries a hub's view objects over a transport: the server stub serves them as A2UI surfaces,
the client stub turns a subscriber's edits and actions into the profile's writes.
_Avoid_: proxy, bridge, adapter (for the carrier)

**Subscriber**:
Anything showing a hub's view objects through the A2UI profile: a renderer, a CLI, an agent, an
inspector.
_Avoid_: client (alone), viewer, listener

**A2UI profile**:
The statewalker conventions on A2UI 1.0, the only wire between a hub and its subscribers: a `hello`
frame for identity and resume, writes as `setData` calls (`callAgentFunction`) answered by
`agentFunctionResponse`, `/meta/version` for versioned writes, field policies in the surface's
metadata, and custom catalog components.
_Avoid_: view protocol, client protocol (for the shared layer)
