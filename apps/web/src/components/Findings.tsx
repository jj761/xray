import { useState } from 'react';
import { RESULT_MARK, RESULT_WORD, type Evidence, type Finding } from '../lib/findings.js';
import { secondsFine } from '../lib/format.js';

/**
 * The findings list and the inspector for the selected one. On wide screens the inspector is a
 * pane to the right; on narrow ones it opens under the selected finding.
 */
export function Findings({ findings, wide }: { findings: Finding[]; wide: boolean }) {
  const [selected, setSelected] = useState(0);
  if (findings.length === 0) {
    return <p className="m-0">Nothing stands out: every scored check passed.</p>;
  }
  const current = findings[Math.min(selected, findings.length - 1)]!;

  const list = (
    <ol
      className="m-0 list-none border-t border-line-strong p-0"
      aria-label="Findings, most serious first"
    >
      {findings.map((f, i) => {
        const active = i === selected;
        return (
          <li key={f.id} className="border-b border-line-soft">
            <button
              type="button"
              aria-expanded={active}
              aria-controls={wide ? 'inspector' : `inspector-${i}`}
              onClick={() => setSelected(i)}
              className={`grid w-full cursor-pointer grid-cols-[6.5rem_1fr] gap-x-3 gap-y-0.5 border-0 bg-transparent px-1 py-2 text-left text-[13px] text-ink sm:grid-cols-[6.5rem_1fr_6rem_8rem] ${active ? 'bg-tint shadow-[inset_3px_0_0_var(--accent)]' : ''}`}
            >
              <span className="pl-1">
                <span aria-hidden="true">{RESULT_MARK[f.result]} </span>
                {RESULT_WORD[f.result]}
              </span>
              <span className={active ? 'font-semibold' : ''}>{f.title}</span>
              <span className="text-muted sm:text-ink">{f.section}</span>
              <span className="mono text-muted sm:text-ink">{f.effect}</span>
            </button>
            {!wide && active && (
              <div id={`inspector-${i}`} className="border-t border-line-soft bg-panel px-3 py-3">
                <InspectorBody finding={f} />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );

  return (
    <div className={wide ? 'grid grid-cols-[minmax(0,1fr)_minmax(360px,440px)] gap-6' : ''}>
      <div>
        <div
          className="mb-1 hidden grid-cols-[6.5rem_1fr_6rem_8rem] gap-x-3 px-1 text-[13px] text-muted sm:grid"
          aria-hidden="true"
        >
          <span className="pl-1">Result</span>
          <span>Finding</span>
          <span>Section</span>
          <span>Effect</span>
        </div>
        {list}
      </div>
      {wide && (
        <aside
          id="inspector"
          aria-labelledby="inspector-title"
          className="self-start border border-line bg-panel px-4 py-3 lg:sticky lg:top-3"
        >
          <p className="note m-0">
            Inspecting finding {selected + 1} of {findings.length}
          </p>
          <h3 id="inspector-title" className="mt-1 mb-0 text-base">
            {current.title}
          </h3>
          <InspectorBody finding={current} />
          <div className="mt-3 flex gap-1.5">
            <button
              type="button"
              className="btn"
              disabled={selected === 0}
              onClick={() => setSelected(selected - 1)}
            >
              Previous finding
            </button>
            <button
              type="button"
              className="btn"
              disabled={selected === findings.length - 1}
              onClick={() => setSelected(selected + 1)}
            >
              Next finding
            </button>
          </div>
        </aside>
      )}
    </div>
  );
}

function InspectorBody({ finding }: { finding: Finding }) {
  return (
    <div className="text-[13px]">
      <p className="mt-2 mb-0">
        <b className="font-semibold">Why it matters.</b> {finding.why}
      </p>
      <p className="mt-2 mb-0">
        <b className="font-semibold">Effect.</b> {finding.section}: {finding.effect}.
      </p>
      <h4 className="mt-3 mb-1 text-[13px] font-semibold">Evidence</h4>
      <EvidenceView evidence={finding.evidence} />
    </div>
  );
}

function EvidenceView({ evidence }: { evidence: Evidence }) {
  switch (evidence.kind) {
    case 'trackers':
      return (
        <>
          <div className="overflow-x-auto">
            <table className="tbl mono border border-line bg-bg [&_td]:pl-2 [&_td]:whitespace-nowrap [&_th]:pl-2">
              <caption className="sr-only">First request to each company</caption>
              <thead>
                <tr>
                  <th scope="col" className="w-[46%]">
                    Company
                  </th>
                  <th scope="col" className="w-[22%]">
                    Category
                  </th>
                  <th scope="col" className="w-[16%]">
                    First at
                  </th>
                  <th scope="col" className="w-[16%]">
                    Requests
                  </th>
                </tr>
              </thead>
              <tbody>
                {evidence.marks.map((m) => (
                  <tr key={m.name}>
                    <th scope="row">{m.name}</th>
                    <td>{m.category === 'advertising' ? 'ad' : 'analytics'}</td>
                    <td>{secondsFine(m.atMs)} s</td>
                    <td>{m.requests}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {evidence.unplaced.length > 0 && (
            <p className="note mt-2 mb-0">
              Also contacted, after the first 150 recorded requests: {evidence.unplaced.join(', ')}.
            </p>
          )}
          <p className="note mt-2 mb-0">
            {evidence.others} other third-party companies (fonts, payments, CDNs and others) are not
            counted. <a href="#privacy">See all companies</a>
          </p>
        </>
      );
    case 'line': {
      const i = evidence.mark === null ? -1 : evidence.text.indexOf(evidence.mark);
      return (
        <pre className="mono m-0 overflow-x-auto border border-line bg-bg px-3 py-2 text-[13px] break-all whitespace-pre-wrap">
          {i === -1 ? (
            evidence.text
          ) : (
            <>
              {evidence.text.slice(0, i)}
              <mark className="bg-transparent font-medium text-ink underline decoration-accent decoration-[3px] underline-offset-[3px]">
                {evidence.mark}
              </mark>
              {evidence.text.slice(i + evidence.mark!.length)}
            </>
          )}
        </pre>
      );
    }
    case 'list':
      return (
        <ul className="mono m-0 list-none border border-line bg-bg px-3 py-2 break-all">
          {evidence.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      );
    case 'text':
      return <p className="m-0 border border-line bg-bg px-3 py-2">{evidence.text}</p>;
  }
}
