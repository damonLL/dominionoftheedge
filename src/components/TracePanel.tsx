import { useRef, useState } from "react";
import { CHAPTERS, STATUS_LABEL, serviceNames } from "../chapters";
import { useTraces, type TraceEntry } from "../trace";
import { artUrl } from "../art";
import { lessonFor, resolveHops, SERVICE_CLASS, StatusPill, timing } from "./trace-parts";
import { UnderTheHood } from "./UnderTheHood";

/**
 * The compact Signal log beside the map: one short card per request or message.
 * Any card, or the Expand button, opens the full-screen view at that entry.
 */
export function TracePanel({ onChapter }: { onChapter: (chapter: number) => void }) {
  const traces = useTraces();
  const root = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<{ id: number | null } | null>(null);
  // The expanded view grows out of this panel and shrinks back into it.
  const origin = () => (root.current?.closest("aside") ?? root.current)?.getBoundingClientRect() ?? null;

  return (
    <div className="trace" ref={root}>
      <header className="trace__head">
        <div>
          <div className="eyebrow">Under the hood</div>
          <h2 className="trace__title">Signal log</h2>
        </div>
        <button
          className="btn btn--ghost btn--small trace__expand"
          onClick={() => setExpanded({ id: null })}
          aria-haspopup="dialog"
        >
          <ExpandIcon /> Expand
        </button>
      </header>
      <p className="trace__sub">Every request and WebSocket message in this game. Pick one to see where it went and the code that ran.</p>

      <ol className="trace__list">
        {traces.map((t, i) => (
          <li key={t.id}>
            <CompactCard entry={t} newest={i === 0} onOpen={() => setExpanded({ id: t.id })} />
          </li>
        ))}
      </ol>

      <section className="roadmap" aria-label="Chapters">
        <div className="eyebrow">Field manual</div>
        <p className="roadmap__hint">Pick a chapter to read what each service does in the game.</p>
        <ol>
          {CHAPTERS.map((c) => (
            <li key={c.n}>
              <button className={`roadmap__item roadmap__item--${c.status}`} onClick={() => onChapter(c.n)}>
                {artUrl(c.patch) ? (
                  <img className="roadmap__patch" src={artUrl(c.patch)} alt="" width={38} height={38} />
                ) : (
                  <span className="roadmap__n">{String(c.n).padStart(2, "0")}</span>
                )}
                <span className="roadmap__body">
                  <span className="roadmap__title">
                    {String(c.n).padStart(2, "0")} · {c.title}
                    {c.status === "current" && <span className="roadmap__now"> (you are here)</span>}
                  </span>
                  <span className="roadmap__svc">{serviceNames(c)}</span>
                  <span className="roadmap__status">
                    <span aria-hidden="true">{STATUS_LABEL[c.status].icon}</span> {STATUS_LABEL[c.status].text}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </section>

      {expanded && (
        <UnderTheHood initial={expanded.id} origin={origin} onClose={() => setExpanded(null)} />
      )}
    </div>
  );
}

function CompactCard({ entry, newest, onOpen }: { entry: TraceEntry; newest: boolean; onOpen: () => void }) {
  const lesson = lessonFor(entry);
  return (
    <button
      className={`tcard ${entry.error ? "tcard--error" : ""} ${newest ? "tcard--open" : ""}`}
      onClick={onOpen}
      aria-haspopup="dialog"
    >
      <span className="tcard__head">
        <span className="tcard__method">{entry.method}</span>
        <span className="tcard__path">{entry.path}</span>
        <StatusPill entry={entry} />
        <span className="tcard__ms">{timing(entry)}</span>
      </span>
      <span className="tcard__short">{entry.error ?? lesson?.short ?? "No lesson for this one yet."}</span>
      {newest && lesson && (
        <span className="tcard__hops" aria-label={`Route: ${resolveHops(lesson, entry).map((h) => (typeof h === "string" ? h : `skipped ${h.name}`)).join(", ")}`}>
          {resolveHops(lesson, entry).map((h, i) =>
            typeof h === "string" ? (
              <span key={i} className={`svc ${SERVICE_CLASS[h] ?? ""}`} aria-hidden="true">{h}</span>
            ) : null,
          )}
        </span>
      )}
      <span className="tcard__more" aria-hidden="true">Learn more</span>
    </button>
  );
}

/** Four corner marks, the usual "make this bigger" symbol. */
export function ExpandIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <path d="M1 4.5V1h3.5M7.5 1H11v3.5M11 7.5V11H7.5M4.5 11H1V7.5" />
    </svg>
  );
}
