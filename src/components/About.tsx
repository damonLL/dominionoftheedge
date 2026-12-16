import { AUTHOR, NOTICE, REPO_PATH, REPO_URL, TRADEMARKS } from "../about";

/** Chapter 3: the event App listens for to open the privacy note over the current screen. */
export const OPEN_PRIVACY = "doe:privacy";

/** A real link to /privacy, so it also works in a new tab, that opens the dialog in place when clicked. */
export function PrivacyLink() {
  return (
    <a
      className="privacy-link"
      href="/privacy"
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        window.dispatchEvent(new Event(OPEN_PRIVACY));
      }}
    >
      Privacy
    </a>
  );
}

/**
 * GitHub's Invertocat, exactly as github.com serves it. GitHub's brand rules allow it
 * as a link to your own project, unmodified: white or black only, no other colours,
 * effects or added artwork.
 */
export function GitHubMark(props: { size?: number }) {
  const s = props.size ?? 16;
  return (
    <svg className="gh-mark" width={s} height={s} viewBox="0 0 24 24" fill="#ffffff" aria-hidden="true" focusable="false">
      <path d="M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943" />
    </svg>
  );
}

/** The project's GitHub repository. "card" is the title screen's corner link; "inline" sits in running text. */
export function GitHubLink(props: { variant?: "card" | "inline" }) {
  if (props.variant === "inline") {
    return (
      <a className="gh-inline" href={REPO_URL} target="_blank" rel="noreferrer">
        <GitHubMark size={13} />
        <span>Source on GitHub</span>
      </a>
    );
  }
  return (
    <a className="gh-card" href={REPO_URL} target="_blank" rel="noreferrer" aria-label={`Source code on GitHub: ${REPO_PATH}`}>
      <GitHubMark size={22} />
      <span className="gh-card__text">
        <span className="gh-card__line">Source on GitHub</span>
        <span className="gh-card__path">{REPO_PATH}</span>
      </span>
    </a>
  );
}

/** The full notice for the title screen: who made it, that it's unofficial, and the trademark line. */
export function UnofficialNotice() {
  return (
    <aside className="notice" aria-label="About this project">
      <span className="notice__tag">Unofficial</span>
      <p className="notice__text">{NOTICE}</p>
      <p className="notice__tm">
        {TRADEMARKS} <PrivacyLink />
      </p>
    </aside>
  );
}

/** One line for the bottom of the screens outside the game, including the ones a join link opens first. */
export function SiteFooter() {
  return (
    <footer className="site-foot">
      <span className="notice__tag">Unofficial</span>
      <span>
        An independent project by {AUTHOR}. Not affiliated with or endorsed by Cloudflare, Inc.
      </span>
      <GitHubLink variant="inline" />
      <PrivacyLink />
    </footer>
  );
}
