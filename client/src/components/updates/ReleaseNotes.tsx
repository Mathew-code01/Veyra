import ReactMarkdown, { type Components } from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";

const releaseNotesSchema = {
  ...defaultSchema,
  tagNames: defaultSchema.tagNames?.filter(
    (tagName) => !["img", "iframe", "video", "audio", "source"].includes(tagName),
  ),
};

function safeHref(value?: string): string | undefined {
  if (!value || value.startsWith("//")) return undefined;
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(value)?.[1]?.toLowerCase();
  return !scheme || ["https", "http", "mailto"].includes(scheme)
    ? value
    : undefined;
}

const components: Components = {
  a: ({ children, href, title }) => {
    const safe = safeHref(href);
    if (!safe) return <>{children}</>;
    const external = /^https?:\/\//i.test(safe);
    return (
      <a
        href={safe}
        title={title}
        target={external ? "_blank" : undefined}
        rel={external ? "noopener noreferrer" : undefined}
        className="text-indigo-700 underline underline-offset-2"
      >
        {children}
      </a>
    );
  },
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-slate-300 pl-3 text-slate-500">
      {children}
    </blockquote>
  ),
  code: ({ children }) => (
    <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.92em] text-indigo-800">
      {children}
    </code>
  ),
  h1: ({ children }) => <h1 className="text-lg font-semibold text-slate-800">{children}</h1>,
  h2: ({ children }) => <h2 className="text-base font-semibold text-slate-800">{children}</h2>,
  h3: ({ children }) => <h3 className="text-sm font-semibold text-slate-800">{children}</h3>,
  h4: ({ children }) => <h4 className="text-sm font-semibold text-slate-800">{children}</h4>,
  h5: ({ children }) => <h5 className="text-xs font-semibold text-slate-800">{children}</h5>,
  h6: ({ children }) => <h6 className="text-xs font-semibold text-slate-800">{children}</h6>,
  li: ({ children }) => <li className="pl-1">{children}</li>,
  ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
  p: ({ children }) => <p className="leading-5">{children}</p>,
  pre: ({ children }) => (
    <pre className="overflow-x-auto rounded-md bg-slate-900 p-3 text-slate-100 [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-inherit">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="max-w-full overflow-x-auto">
      <table className="border-collapse text-left">{children}</table>
    </div>
  ),
  td: ({ children }) => <td className="border border-slate-200 px-2 py-1">{children}</td>,
  th: ({ children }) => (
    <th className="border border-slate-200 px-2 py-1 font-semibold">{children}</th>
  ),
  ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
};

export function ReleaseNotes({ markdown }: { markdown: string }) {
  if (!markdown.trim()) {
    return <p className="text-xs text-slate-500">No release notes provided.</p>;
  }

  return (
    <div className="max-h-64 space-y-2 overflow-y-auto pr-2 text-xs leading-relaxed text-slate-600">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeRaw, [rehypeSanitize, releaseNotesSchema]]}
        components={components}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
