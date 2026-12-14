---
"@statewalker/shared-views": minor
"@statewalker/shared-views-react": patch
---

`AccessPolicy.canRun(clientId, object, action)`: a run it forbids is refused `not-writable` and runs no handler. `ServeOptions.clientId(claimed)`: the server decides who a connection is (an authenticated user's id), so a client cannot take another's id by its `hello`. `ViewHub`, `ClientStub` and `SurfaceMirror` keep their constructor arguments in plain fields, so their sources run under Node's type stripping. From the platform prototype (statewalker/statewalker-root#759).
