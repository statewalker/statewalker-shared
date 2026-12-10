import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  createRegistry,
  type FileFunctions,
  type OpenedFile,
  SurfaceMirror,
  ViewsSurfaces,
} from "../src/index.js";
import { Attachments, attachmentsHub } from "./fixtures/attachments.js";
import { setup } from "./support.js";

afterEach(cleanup);

const file = (name: string, text: string, type = "text/plain") => new File([text], name, { type });

/** Host file functions that record their calls; `picked` is what the picker returns. */
function fakeFiles(picked: File[] = [], opened?: OpenedFile | Error) {
  const calls = { open: [] as unknown[], upload: [] as unknown[], pick: [] as unknown[] };
  const files: FileFunctions = {
    async openFile(request) {
      calls.open.push(request);
      if (opened instanceof Error) throw opened;
      return opened ?? { name: "report.txt", type: "text/plain", content: new Blob(["hello"]) };
    },
    async uploadFile(request, content) {
      calls.upload.push({ ...request, text: await content.text() });
      return {
        upload: `u-${request.name}`,
        name: request.name,
        size: request.size,
        type: request.type,
      };
    },
    async pickFiles(options) {
      calls.pick.push(options);
      return picked;
    },
  };
  return { files, calls };
}

async function renderAttachments(files?: FileFunctions) {
  const env = setup(attachmentsHub());
  env.hub.publish(new Attachments("att"));
  const a = env.connect("a");
  const mirror = new SurfaceMirror(a.client, createRegistry(), { files });
  render(<ViewsSurfaces mirror={mirror} />);
  await env.settle();
  /** Clicks a button and lets the transfer and its writes settle. */
  const click = async (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
    for (let i = 0; i < 5; i++) {
      await act(() => new Promise((r) => setTimeout(r, 0)));
      await env.settle();
    }
  };
  return { ...env, client: a.client, mirror, click };
}

describe("openFile", () => {
  it("opens the file a button names through the host, and previews it", async () => {
    const { files, calls } = fakeFiles();
    const { click, mirror } = await renderAttachments(files);
    expect(mirror.errors).toEqual([]);
    await click("Open report");
    expect(calls.open).toEqual([{ surfaceId: "att", uri: "run:root/data/report.txt" }]);
    const dialog = screen.getByRole("dialog", { name: /report\.txt/ });
    expect(dialog).toBeTruthy();
    expect(screen.getByRole("link", { name: /Download/ }).getAttribute("download")).toBe(
      "report.txt",
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a failed open to its opener", async () => {
    const { files } = fakeFiles([], new Error("not-found: no such file"));
    const { click } = await renderAttachments(files);
    await click("Open report");
    expect(screen.getByRole("status").textContent).toMatch(/report.*not-found: no such file/);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("uploadFile", () => {
  it("uploads each picked file and writes what they staged to the draft", async () => {
    const { files, calls } = fakeFiles([file("a.txt", "AAA"), file("b.md", "BB", "")]);
    const { click, hub } = await renderAttachments(files);
    await click("Upload files");
    expect(calls.pick).toEqual([{ accept: ["text/plain", ".md"], multiple: true }]);
    expect(calls.upload).toEqual([
      {
        surfaceId: "att",
        field: "/files",
        name: "a.txt",
        type: "text/plain",
        size: 3,
        text: "AAA",
      },
      { surfaceId: "att", field: "/files", name: "b.md", type: "", size: 2, text: "BB" },
    ]);
    expect(hub.get("att")?.value("files")).toEqual([
      { upload: "u-a.txt", name: "a.txt", size: 3, type: "text/plain" },
      { upload: "u-b.md", name: "b.md", size: 2, type: "" },
    ]);
  });

  it.each([
    ["too many files", [file("a.txt", "a"), file("b.txt", "b"), file("c.txt", "c")], /at most 2/],
    ["a file too large", [file("a.txt", "x".repeat(101))], /a\.txt.*larger than 100 B/],
    ["a type not accepted", [file("a.png", "x", "image/png")], /a\.png.*not accepted/],
  ])("refuses %s before uploading", async (_what, picked, message) => {
    const { files, calls } = fakeFiles(picked);
    const { click, hub } = await renderAttachments(files);
    await click("Upload files");
    expect(calls.upload).toEqual([]);
    expect(hub.get("att")?.value("files")).toEqual([]);
    expect(screen.getByRole("status").textContent).toMatch(message);
  });

  it("does nothing when the picker is cancelled", async () => {
    const { files, calls } = fakeFiles([]);
    const { click } = await renderAttachments(files);
    await click("Upload files");
    expect(calls.upload).toEqual([]);
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("without file functions", () => {
  it("says the host offers no files, and web_core accepts the surface", async () => {
    const { click, mirror } = await renderAttachments(undefined);
    expect(mirror.errors).toEqual([]);
    await click("Open report");
    expect(screen.getByRole("status").textContent).toMatch(/files are not available/);
  });
});
