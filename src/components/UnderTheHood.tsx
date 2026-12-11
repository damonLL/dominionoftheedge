// The expanded Signal log. It grows out of the side panel to fill the screen,
// and for one request or message shows: the route it took, each step with its
// timing, why it matters, the code that handled it and what was sent.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import snippets from "virtual:snippets";
import { TIMER_NOTE, type Lesson } from "../lessons";
import { useTraces, type TraceEntry } from "../trace";
import { usePrefs } from "../prefs";
import { useEscape } from "../use-escape";
import { engineReadZero, formatPayload, isPush, lessonFor, resolveHops, SERVICE_CLASS, StatusPill, Steps, timing, whereItRan } from "./trace-parts";

/** Matches the clip-path transition in styles.css (.uth). */
const DURATION = 420;

/** A clip-path that covers exactly the given rectangle, or the top-right corner. */
function insetFrom(r: DOMRect | null): string {
  if (!r) return `inset(0px 0px ${innerHeight}px ${innerWidth}px)`;
  return `inset(${r.top}px ${innerWidth - r.right}px ${innerHeight - r.bottom}px ${r.left}px)`;
}

export function UnderTheHood(props: { initial: number | null; origin: () => DOMRect | null; onClose: () => void }) {
  const { origin, onClose } = props;
  const traces = useTraces();
  const { reduceMotion } = usePrefs();
  const [selectedId, setSelectedId] = useState<number | null>(props.initial);
  const entry = traces.find((t) => t.id === selectedId) ?? traces[0] ?? null;
  const [from, setFrom] = useState(() => insetFrom(origin()));
  // With reduced motion there's no growing animation: start fully open.
  const [open, setOpen] = useState(reduceMotion);
  const leaving = useRef(false);
  const dialog = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);

  // Start clipped to the panel's rectangle, then grow to the full screen on the next frame.
  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setOpen(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const close = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    if (reduceMotion) return onClose();
    // The panel may have moved (a resize, say), so shrink back to where it is now.
    setFrom(insetFrom(origin()));
    setOpen(false);
    window.setTimeout(onClose, DURATION);
  }, [onClose, origin, reduceMotion]);

  // Focus the dialog on open and give focus back to whatever opened it.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeButton.current?.focus({ preventScroll: true });
    return () => opener?.focus?.({ preventScroll: true });
  }, []);

  useEscape(close);

  // Braces matter: scrollTo() returns a Promise in current browsers, and an effect may only return a cleanup function.
  useEffect(() => {
    main.current?.scrollTo({ top: 0 });
  }, [entry?.id]);

  // Keep Tab inside the dialog while it's open.
  const trapTab = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !dialog.current) return;
    const items = dialog.current.querySelectorAll<HTMLElement>("button, a[href], [tabindex]:not([tabindex='-1'])");
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first?.focus();
    }
  };

  return createPortal(
    <div
      ref={dialog}
      className={`uth ${open ? "uth--open" : ""}`}
      style={{ "--from": from } as React.CSSProperties}
      role="dialog"
      aria-modal="true"
      aria-labelledby="uth-title"
      onKeyDown={trapTab}
    >
      <div className="uth__inner">
        <header className="uth__head">
          <div>
            <div className="eyebrow">Under the hood <span className="notice__tag">Unofficial</span></div>
            <h2 id="uth-title" className="uth__title">Signal log</h2>
          </div>
          <p className="uth__intro">
            Pick a call to see where it went, what each part of Cloudflare did, the code that handled it and what was sent.
          </p>
          <button ref={closeButton} className="btn btn--ghost btn--small" onClick={close}>
            Close <kbd>Esc</kbd>
          </button>
        </header>

        <div className="uth__body">
          <nav className="uth__rail" aria-label="Requests and messages, newest first">
            <ol>
              {traces.map((t) => {
                const on = t.id === entry?.id;
                return (
                  <li key={t.id}>
                    <button
                      className={`uth__call ${on ? "uth__call--on" : ""} ${t.error ? "uth__call--error" : ""}`}
                      aria-current={on ? "true" : undefined}
                      onClick={() => setSelectedId(t.id)}
                    >
                      <span className="uth__call-row">
                        <span className="tcard__method">{t.method}</span>
                        <span className="tcard__path">{t.path}</span>
                        <span className="tcard__ms">{timing(t)}</span>
                      </span>
                      <span className="uth__call-title">{lessonFor(t)?.title ?? "Request"}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <article className="uth__main" ref={main}>
            {entry ? <Detail entry={entry} /> : <p className="uth__none">Nothing has happened yet.</p>}
          </article>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Detail({ entry }: { entry: TraceEntry }) {
  const lesson = lessonFor(entry);
  const pushed = isPush(entry);
  const hasPayload = entry.sent !== undefined || entry.received !== undefined;
  const nothingSent = pushed
    ? "Nothing. The Durable Object sent this without being asked."
    : entry.method === "GET"
      ? "No body. A GET request is only its URL."
      : "Nothing was recorded.";

  return (
    <>
      <header className="uth__top">
        <div className="uth__line">
          <span className="tcard__method">{entry.method}</span>
          <span className="uth__path">{entry.path}</span>
          <StatusPill entry={entry} />
          <span className="tcard__ms">{timing(entry)}</span>
        </div>
        <h3 className="uth__h">{lesson?.title ?? `${entry.method} ${entry.path}`}</h3>
        <p className="uth__where">
          {whereItRan(entry)}
          {entry.server?.ray && <span className="tcard__ray">Ray {entry.server.ray}</span>}
        </p>
      </header>

      {lesson && <Route lesson={lesson} entry={entry} />}

      <div className="uth__cols">
        <div className="uth__col">
          <Section title="What happened">
            <Steps entry={entry} />
            {entry.error && <p className="tcard__error">{entry.error}</p>}
          </Section>
          {lesson && (
            <Section title="Why it matters">
              <div className="uth__prose">
                <p>{lesson.body}</p>
                {lesson.more?.map((p) => <p key={p}>{p}</p>)}
                {engineReadZero(entry) && (
                  <p className="lesson__note">
                    {TIMER_NOTE.body}{" "}
                    <a href={TIMER_NOTE.href} target="_blank" rel="noreferrer">Why?</a>
                  </p>
                )}
              </div>
            </Section>
          )}
          {lesson && (
            <Section title="Read more">
              <ul className="uth__docs">
                {lesson.docs.map((d) => (
                  <li key={d.href}>
                    <a href={d.href} target="_blank" rel="noreferrer">{d.label} ↗</a>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>

        <div className="uth__col">
          {lesson && lesson.snippets.length > 0 && (
            <Section title="The code that ran">
              {lesson.snippets.map((id) => <Code key={id} id={id} />)}
            </Section>
          )}
          {hasPayload && (
            <>
              <Section title={entry.method === "WS" ? "What the browser sent" : "Request body"}>
                {entry.sent !== undefined ? <pre className="uth__json">{formatPayload(entry.sent)}</pre> : <p className="uth__none">{nothingSent}</p>}
              </Section>
              <Section title={entry.method === "WS" ? "What came back" : "Response body"}>
                {entry.received !== undefined ? (
                  <pre className="uth__json">{formatPayload(entry.received)}</pre>
                ) : (
                  <p className="uth__none">No response body.</p>
                )}
                <p className="uth__fine">Seat tokens are hidden, and long lists are shortened to their first few items.</p>
              </Section>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="uth__sec">
      <h4 className="uth__sec-title">{title}</h4>
      {children}
    </section>
  );
}

/** The services the request passed through, left to right, with the time spent in each. */
function Route({ lesson, entry }: { lesson: Lesson; entry: TraceEntry }) {
  const steps = entry.server ? entry.server.steps : entry.steps;
  const msIn = (name: string, first: boolean) => {
    if (name === "Browser") return first && !isPush(entry) ? entry.clientMs : undefined;
    const timed = steps.filter((s) => s.service === name && s.ms !== undefined);
    return timed.length ? timed.reduce((n, s) => n + s.ms!, 0) : undefined;
  };
  return (
    <Section title="The route">
      <ol className="route">
        {resolveHops(lesson, entry).map((h, i) => {
          const name = typeof h === "string" ? h : h.name;
          const ms = typeof h === "string" ? msIn(name, i === 0) : undefined;
          return (
            <li key={i} className={`route__hop ${SERVICE_CLASS[name] ?? ""} ${typeof h === "string" ? "" : "route__hop--skipped"}`}>
              <span className="route__name">{name}</span>
              {typeof h !== "string" ? (
                <span className="route__note">Not used. {h.skipped}.</span>
              ) : (
                ms !== undefined && <span className="route__note">{ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms</span>
              )}
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

/** A real excerpt from the repository, with its file and line numbers. */
function Code({ id }: { id: string }) {
  const s = snippets[id];
  if (!s) return null;
  const lines = s.code.split("\n");
  return (
    <figure className="code">
      <figcaption className="code__file">
        <code>{s.file}</code>
        <span>
          lines {s.line} to {s.line + lines.length - 1}
        </span>
      </figcaption>
      <pre className="code__pre">
        <code>
          {lines.map((l, i) => (
            <span key={i} className={/^\s*(\/\/|\/\*\*|\*|--)/.test(l) ? "code__line code__line--comment" : "code__line"}>
              <span className="code__n" aria-hidden="true">
                {s.line + i}
              </span>
              {l}
              {"\n"}
            </span>
          ))}
        </code>
      </pre>
    </figure>
  );
}
