// Test fixture (ported from the views-a2ui prototype): a place to describe, its fields drafts that
// people and agents fill, with Submit and Reset view.

import { defineViewType, ui, ViewObject } from "../../src/index.js";

export class Form extends ViewObject {
  override type = "Form";

  constructor(id: string) {
    super(id);
    this.title = "Describe a place";
    this.addField("name", { title: "Name", type: "string", maxLength: 60 }, "");
    this.addField("description", { title: "Description", type: "string" }, "");
    this.addField("lat", { title: "Latitude", type: "number", minimum: -90, maximum: 90 }, "");
    this.addField("lng", { title: "Longitude", type: "number", minimum: -180, maximum: 180 }, "");
    this.addAction("submit", "Submit");
    this.addAction("reset", "Reset view");
  }
}

/** Fields the form cannot be submitted without. */
export const REQUIRED = new Set(["name", "lat", "lng"]);

export const FormType = defineViewType<Form>({
  type: "Form",
  create: (id) => new Form(id),
  a2ui: {
    fields: { "/name": "name", "/description": "description", "/lat": "lat", "/lng": "lng" },
    components: (form) => {
      const field = (name: string, opts: { long?: boolean; placeholder?: string } = {}) => {
        const f = form.fields[name];
        if (!f) throw new Error(`no field ${name}`);
        return ui.textField(name, `/${name}`, f.label, f.schema, {
          required: REQUIRED.has(name),
          ...opts,
        });
      };
      return [
        ui.card("root", "body"),
        ui.column("body", ["title", "name", "description", "coords", "actions", "submitStatus"]),
        ui.text("title", `## ${form.title}`),
        field("name", { placeholder: "What is this place?" }),
        field("description", { long: true }),
        ui.row("coords", ["lat", "lng"]),
        field("lat", { placeholder: "pick on the map" }),
        field("lng", { placeholder: "pick on the map" }),
        ui.row("actions", ["submit", "reset"]),
        ...ui.button("submit", form.actions.submit?.label ?? "Submit", "submit", { primary: true }),
        ...ui.button("reset", form.actions.reset?.label ?? "Reset", "reset"),
        ui.notice("submitStatus", "/meta/actions/submit/error"),
      ];
    },
  },
});
