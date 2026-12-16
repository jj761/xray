import { parseMarkdown, type Block, type Inline } from '../lib/markdown.js';

function Text({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) => {
        switch (p.t) {
          case 'text':
            return <span key={i}>{p.v}</span>;
          case 'code':
            return (
              <code key={i} className="mono rounded-sm bg-panel px-1 text-[0.9em]">
                {p.v}
              </code>
            );
          case 'strong':
            return (
              <strong key={i} className="font-semibold">
                {p.v}
              </strong>
            );
          case 'link':
            // Links in our docs point at files in the repository; only web links are kept.
            return /^https?:\/\//.test(p.href) ? (
              <a key={i} href={p.href}>
                {p.v}
              </a>
            ) : (
              <span key={i}>{p.v}</span>
            );
        }
      })}
    </>
  );
}

function BlockView({ b, skipTitle }: { b: Block; skipTitle: boolean }) {
  switch (b.t) {
    case 'heading':
      if (b.level === 1)
        return skipTitle ? null : (
          <h1 id={b.id}>
            <Text parts={b.text} />
          </h1>
        );
      return b.level === 2 ? (
        <h2 id={b.id} className="scroll-mt-4">
          <Text parts={b.text} />
        </h2>
      ) : (
        <h3 id={b.id} className="mt-5 mb-1 text-sm">
          <Text parts={b.text} />
        </h3>
      );
    case 'paragraph':
      return (
        <p>
          <Text parts={b.text} />
        </p>
      );
    case 'list':
      return (
        <ul className="pl-5">
          {b.items.map((it, i) => (
            <li key={i} className="mb-1">
              <Text parts={it} />
            </li>
          ))}
        </ul>
      );
    case 'quote':
      return (
        <blockquote className="mx-0 border-l-2 border-line-strong pl-3 text-ink-2">
          <Text parts={b.text} />
        </blockquote>
      );
    case 'code':
      return (
        <pre className="mono overflow-x-auto border border-line bg-panel px-3 py-2 text-[13px]">
          {b.v}
        </pre>
      );
    case 'table':
      return (
        <div className="overflow-x-auto">
          <table className="tbl my-3 [&_td]:text-sm [&_th]:text-sm">
            <thead>
              <tr>
                {b.head.map((h, i) => (
                  <th key={i} scope="col">
                    <Text parts={h} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) =>
                    j === 0 ? (
                      <th key={j} scope="row">
                        <Text parts={c} />
                      </th>
                    ) : (
                      <td key={j}>
                        <Text parts={c} />
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

/** Renders one of our Markdown docs. The page supplies its own h1, so the doc's is skipped. */
export function Markdown({ source }: { source: string }) {
  return (
    <>
      {parseMarkdown(source).map((b, i) => (
        <BlockView key={i} b={b} skipTitle />
      ))}
    </>
  );
}
