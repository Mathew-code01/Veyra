import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReleaseNotes } from "../../../client/src/components/updates/ReleaseNotes";

function renderNotes(markdown: string): string {
  return renderToStaticMarkup(createElement(ReleaseNotes, { markdown }));
}

describe("release notes rendering", () => {
  it("renders headings, paragraphs, lists, links, emphasis, inline code, and fenced code", () => {
    const markup = renderNotes(`# Release notes

A **bold** and *italic* paragraph with \`inline()\` and [details](https://example.com).

1. First
2. Second

- Fast
- Reliable

\`\`\`ts
const ready = true;
\`\`\``);

    expect(markup).toContain("<h1");
    expect(markup).toContain("<p");
    expect(markup).toContain("<ol");
    expect(markup).toContain("<ul");
    expect(markup).toContain("<strong>bold</strong>");
    expect(markup).toContain("<em>italic</em>");
    expect(markup).toContain("<code");
    expect(markup).toContain("<pre");
    expect(markup).toContain('href="https://example.com"');
  });

  it("renders HTML-formatted notes as elements instead of displaying their tags", () => {
    const markup = renderNotes(
      "<h2>Highlights</h2>\n<p>A <strong>safer</strong> release.</p>\n<ul><li>First</li></ul>",
    );

    expect(markup).toContain("<h2");
    expect(markup).toContain("<strong>safer</strong>");
    expect(markup).toContain("<ul");
    expect(markup).not.toContain("&lt;h2&gt;");
  });

  it("removes unsafe HTML, attributes, links, and remote images", () => {
    const markup = renderNotes(
      '<h2 onclick="run()">Update</h2><script>run()</script><img src="https://tracker.invalid/pixel" onerror="run()" alt="tracker"><a href="javascript:run()">unsafe link</a><a href="//tracker.invalid/path">external relative link</a>',
    );

    expect(markup).toContain("Update");
    expect(markup).toContain("unsafe link");
    expect(markup).not.toContain("onclick");
    expect(markup).not.toContain("script");
    expect(markup).not.toContain("run()");
    expect(markup).not.toContain("tracker.invalid");
    expect(markup).not.toContain("javascript:");
    expect(markup).not.toContain('href="//tracker.invalid/path"');
  });

  it("preserves HTML-like text inside fenced code blocks", () => {
    const markup = renderNotes("```html\n<div>example</div>\n```");

    expect(markup).toContain("&lt;div&gt;example&lt;/div&gt;");
  });

  it("provides a readable message when notes are empty", () => {
    expect(renderNotes("  \n")).toContain("No release notes provided.");
  });
});
