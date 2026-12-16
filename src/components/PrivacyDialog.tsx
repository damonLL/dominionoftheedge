import { PRIVACY_LINKS, PRIVACY_SECTIONS, PRIVACY_UPDATED, privacyIntro } from "../privacy";
import { useDialog } from "../use-dialog";

/** Chapter 3: what the game keeps about you and how to remove it. Also opened by /privacy. */
export function PrivacyDialog(props: { onClose: () => void }) {
  const { ref, onKeyDown } = useDialog(props.onClose);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="privacy-title" onClick={props.onClose}>
      <div ref={ref} className="modal panel privacy" onClick={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <div className="eyebrow">Updated {PRIVACY_UPDATED}</div>
        <h2 id="privacy-title" className="modal__title">Privacy</h2>
        <p className="privacy__intro">{privacyIntro(location.host)}</p>
        {PRIVACY_SECTIONS.map((s) => (
          <section key={s.title} className="privacy__section">
            <h3 className="privacy__h">{s.title}</h3>
            {s.paragraphs?.map((p) => (
              <p key={p}>{p}</p>
            ))}
            {s.items && (
              <ul>
                {s.items.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
        <p className="privacy__links">
          {PRIVACY_LINKS.map((l, i) => (
            <span key={l.href}>
              {i > 0 && " · "}
              <a href={l.href} target="_blank" rel="noreferrer">
                {l.label}
              </a>
            </span>
          ))}
        </p>
        <div className="signup__actions">
          <button className="btn btn--ghost" onClick={props.onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
