// Chapter 4: the match's comms channel. Every seat sees every message, and the
// AI commanders read the latest ones at the start of each round.

import { useEffect, useRef, useState } from "react";
import { FACTIONS, type FactionId } from "../../engine";
import type { CommsMessage } from "../../shared/match";
import { usePalette } from "../prefs";
import { FactionMark } from "./FactionMark";

const MAX_LENGTH = 200;

export function CommsPanel(props: {
  code: string;
  messages: CommsMessage[];
  /** The faction you'd post as, or null to only read. */
  speaker: FactionId | null;
  aiPresent: boolean;
  disabled: boolean;
  onSay: (faction: FactionId, text: string) => void;
}) {
  const { messages, speaker } = props;
  const palette = usePalette();
  const [text, setText] = useState("");
  const storageKey = `doe:muted:${props.code}`;
  const [muted, setMuted] = useState<FactionId[]>(() => {
    try { return (sessionStorage.getItem(storageKey) ?? "").split(",").filter((f): f is FactionId => Object.hasOwn(FACTIONS, f)); }
    catch { return []; }
  });
  function toggle(f: FactionId) {
    const next = muted.includes(f) ? muted.filter((v) => v !== f) : [...muted, f];
    setMuted(next);
    try { sessionStorage.setItem(storageKey, next.join(",")); } catch { /* Keep the tab's in-memory setting. */ }
  }
  const visible = messages.filter((m) => !muted.includes(m.faction));
  const list = useRef<HTMLOListElement>(null);

  // Keep the newest message in view.
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [visible.at(-1)?.at, muted]);

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!speaker || !clean) return;
    props.onSay(speaker, clean);
    setText("");
  };

  return (
    <section className="comms" aria-label="Comms channel">
      <div className="comms__head">
        <span className="eyebrow">Comms</span>
        <span className="comms__hint">{props.aiPresent ? "Every commander sees these, AI commanders too" : "Every commander sees these"}</span>
      </div>
      {muted.length > 0 && <div className="comms__muted">{muted.map((f) => (
        <button key={f} onClick={() => toggle(f)}>Unmute {FACTIONS[f].short}</button>
      ))}</div>}
      <ol className="comms__list" ref={list} aria-live="polite">
        {messages.length === 0 && <li className="comms__empty">No messages yet. Propose a truce, or a betrayal.</li>}
        {visible.map((m, i) => (
          <li key={`${m.at}-${i}`} className="comms__msg" style={{ "--c": palette.faction[m.faction] } as React.CSSProperties}>
            <span className="comms__who">
              <FactionMark faction={m.faction} size={9} /> {FACTIONS[m.faction].short}
              {m.ai && <span className="ai-badge comms__ai">AI</span>}
              <span className="comms__round">R{m.round}</span>
              {m.faction !== speaker && <button className="comms__mute" aria-label={`Mute ${FACTIONS[m.faction].short} in this tab`} onClick={() => toggle(m.faction)}>Mute</button>}
            </span>
            <span className="comms__text">{m.text}</span>
          </li>
        ))}
      </ol>
      {speaker && (
        <form className="comms__form" onSubmit={send}>
          <input
            className="comms__input"
            value={text}
            maxLength={MAX_LENGTH}
            placeholder={`Message as ${FACTIONS[speaker].short}`}
            aria-label={`Message to every commander, as ${FACTIONS[speaker].short}`}
            onChange={(e) => setText(e.target.value)}
          />
          <button className="btn btn--ghost btn--small" type="submit" disabled={props.disabled || !text.trim()}>
            Send
          </button>
        </form>
      )}
    </section>
  );
}
