/* oxlint-disable eslint/no-new-func, typescript/no-implied-eval -- these tests compile the serialized panel script to catch syntax errors before packaging. */
import { describe, expect, it } from "vitest";

import { renderTogetherPanelHtml, renderTogetherPanelScript } from "./panel";

describe("together panel document", () => {
  it("serializes a syntactically valid script with the plugin id", () => {
    const script = renderTogetherPanelScript("together");

    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain("together");
  });

  it("renders a self-contained HTML document with shared styles", () => {
    const html = renderTogetherPanelHtml("together");

    expect(html).toContain("<!doctype html>");
    expect(html).toContain("<title>Together</title>");
    expect(html).toContain("lounge-ui-scope");
    expect(html).toContain("pluginId");

    const match = /<script>(?<script>[\s\S]*)<\/script>/u.exec(html);

    expect(match?.groups?.script).toBeDefined();
    expect(() => new Function(match?.groups?.script ?? "")).not.toThrow();
  });

  it("hides inactive sections with the hidden attribute", () => {
    const html = renderTogetherPanelHtml("together");

    expect(html).toContain("[hidden]{display:none!important}");
  });

  it("includes short instructions for the main actions", () => {
    const script = renderTogetherPanelScript("together");

    expect(script).toContain("Shown to the other people in the room.");
    expect(script).toContain("Paste the room code someone shared with you.");
    expect(script).toContain(
      "Share this code with the people you want to invite."
    );
    expect(script).toContain(
      "Add a YouTube or YouTube Music playlist, then reorder or remove items."
    );
  });
});
