# @statewalker/shared-views-react

## 0.1.0

### Minor Changes

- 407cd00: First release: view objects served as A2UI surfaces through the statewalker A2UI profile (`@statewalker/shared-views`), and their React renderer (`@statewalker/shared-views-react`). Released with the FSM process engine (statewalker/statewalker-root#669).
- 9dc9573: Public names reviewed against the glossaries before the first release (statewalker/statewalker-root#669): `Binding` is `DataBinding`, `Json` is `JsonObject`, `HubEvent` is `ViewHubEvent`, `ContinuousOptions` is `ContinuousBindingOptions` (`@statewalker/shared-views`); `ComponentCatalog` is `ComponentMap`, `ViewComponent` is `ComponentRenderer`, `BASIC_COMPONENTS` is `BASIC_COMPONENT_TYPES`, `RegistryOptions` is `SurfacesOptions` (`@statewalker/shared-views-react`).

### Patch Changes

- 7e2a27c: `AccessPolicy.canRun(clientId, object, action)`: a run it forbids is refused `not-writable` and runs no handler. `ServeOptions.clientId(claimed)`: the server decides who a connection is (an authenticated user's id), so a client cannot take another's id by its `hello`. `ViewHub`, `ClientStub` and `SurfaceMirror` keep their constructor arguments in plain fields, so their sources run under Node's type stripping. From the platform prototype (statewalker/statewalker-root#759).
- Updated dependencies [407cd00]
- Updated dependencies [9dc9573]
- Updated dependencies [7e2a27c]
  - @statewalker/shared-views@0.1.0
