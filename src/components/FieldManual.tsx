import { useEffect, useRef, useState } from "react";
import { CHAPTERS, STATUS_LABEL, type Chapter } from "../chapters";
import { useEscape } from "../use-escape";
import { artUrl } from "../art";
import { SiteFooter } from "./About";

const pad = (n: number) => String(n).padStart(2, "0");
const CURRENT = CHAPTERS.find((c) => c.status === "current")?.n ?? 0;
const BUILT = CURRENT === 0 ? "Chapter 0 is" : CURRENT === 1 ? "Chapters 0 and 1 are" : `Chapters 0 to ${CURRENT} are`;

/** Chapter briefings: what each Cloudflare service is and the job it does in this game. */
export function FieldManual({ initial, onClose }: { initial: number; onClose: () => void }) {
  const [selected, setSelected] = useState(initial);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const chapter = CHAPTERS[selected] ?? CHAPTERS[0]!;

  // Focus the chosen chapter on open, close on Escape, and hand focus back to whatever opened the manual.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    tabs.current[initial]?.focus();
    return () => opener?.focus?.();
  }, [initial]);
  useEscape(onClose);

  // Arrow keys move between chapters (WAI-ARIA tabs pattern).
  const onTabKey = (e: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    const jump = e.key === "Home" ? 0 : e.key === "End" ? CHAPTERS.length - 1 : null;
    if (step === undefined && jump === null) return;
    e.preventDefault();
    const next = jump ?? (selected + step! + CHAPTERS.length) % CHAPTERS.length;
    setSelected(next);
    tabs.current[next]?.focus();
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="manual-title" onClick={onClose}>
      <div className="modal panel manual" onClick={(e) => e.stopPropagation()}>
        <header className="manual__head">
          <div>
            <div className="eyebrow">Field manual</div>
            <h2 id="manual-title" className="modal__title">Six chapters, one game</h2>
            <p className="manual__intro">
              Each chapter adds Cloudflare services to this same game. {BUILT} built and playable now.
              The later chapters are still being built, and their briefings describe what each service will do when it
              arrives.
            </p>
          </div>
          <button className="btn btn--ghost btn--small manual__close" onClick={onClose}>
            Close <kbd>Esc</kbd>
          </button>
        </header>

        <div className="manual__body">
          <div className="manual__tabs" role="tablist" aria-label="Chapters" aria-orientation="vertical">
            {CHAPTERS.map((c, i) => {
              const status = STATUS_LABEL[c.status];
              const on = i === selected;
              return (
                <button
                  key={c.n}
                  ref={(el) => {
                    tabs.current[i] = el;
                  }}
                  role="tab"
                  id={`manual-tab-${c.n}`}
                  aria-selected={on}
                  aria-controls="manual-panel"
                  tabIndex={on ? 0 : -1}
                  className={`mtab mtab--${c.status} ${on ? "mtab--on" : ""}`}
                  onClick={() => setSelected(i)}
                  onKeyDown={onTabKey}
                >
                  {artUrl(c.patch) ? (
                    <img className="mtab__patch" src={artUrl(c.patch)} alt="" width={40} height={40} />
                  ) : (
                    <span className="mtab__n">{pad(c.n)}</span>
                  )}
                  <span className="mtab__text">
                    <span className="mtab__title">
                      {pad(c.n)} · {c.title}
                    </span>
                    <span className="mtab__status">
                      <span aria-hidden="true">{status.icon}</span> {status.text}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <Briefing chapter={chapter} />
        </div>
        <SiteFooter />
      </div>
    </div>
  );
}

function Briefing({ chapter: c }: { chapter: Chapter }) {
  const status = STATUS_LABEL[c.status];
  const patch = artUrl(c.patch);
  return (
    <section
      key={c.n}
      id="manual-panel"
      className={`briefing briefing--${c.status}`}
      role="tabpanel"
      aria-labelledby={`manual-tab-${c.n}`}
      tabIndex={0}
    >
      <div className="briefing__top">
        <div>
          <div className={`briefing__status briefing__status--${c.status}`}>
            <span aria-hidden="true">{status.icon}</span> Chapter {pad(c.n)} · {status.text}
          </div>
          <h3 className="briefing__title">{c.title}</h3>
          <p className="briefing__summary">{c.summary}</p>
        </div>
        {patch && <img className="briefing__patch" src={patch} alt="" width={112} height={112} />}
      </div>

      {c.tryIt && (
        <p className="briefing__try">
          <span className="briefing__label">Try it now</span>
          {c.tryIt}
        </p>
      )}

      <h4 className="briefing__h">
        Services in this chapter
      </h4>
      <ul className="services">
        {c.services.map((s) => (
          <li key={s.name} className="service">
            <div className="service__name">{s.name}</div>
            <dl className="service__rows">
              <div>
                <dt>What it is</dt>
                <dd>{s.what}</dd>
              </div>
              <div>
                <dt>{c.status === "current" || c.status === "done" ? "Its job here" : "Its job in this chapter"}</dt>
                <dd>{s.role}</dd>
              </div>
            </dl>
            <a className="service__docs" href={s.href} target="_blank" rel="noreferrer">
              {s.name} docs <span aria-hidden="true">↗</span>
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </li>
        ))}
      </ul>

      {c.note && (
        <div className="lesson briefing__note">
          <div className="lesson__title">{c.note.title}</div>
          <p>{c.note.body}</p>
        </div>
      )}

      {c.files && (
        <p className="briefing__files">
          <span className="briefing__label">Read the code</span>
          {c.files.map((f) => (
            <code key={f}>{f}</code>
          ))}
        </p>
      )}
    </section>
  );
}
