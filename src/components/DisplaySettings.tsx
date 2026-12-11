import { useEffect, useRef } from "react";
import { FACTION_IDS, FACTIONS } from "../../engine";
import { PALETTES, setPrefs, usePrefs, type PaletteId } from "../prefs";
import { useEscape } from "../use-escape";
import { HULLS, MarkPath } from "./FactionMark";

export function DisplaySettings({ onClose }: { onClose: () => void }) {
  const prefs = usePrefs();
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
  }, []);
  useEscape(onClose);

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="display-title" onClick={onClose}>
      <div className="modal panel display" onClick={(e) => e.stopPropagation()}>
        <div className="eyebrow">Display and accessibility</div>
        <h2 id="display-title" className="modal__title">Console settings</h2>
        <p className="display__intro">
          Colour is never the only signal. Every faction has its own ship shape and mark, and every outcome has an icon or
          line style. The palettes change which colours are used.
        </p>

        <fieldset className="display__group">
          <legend>Colour palette</legend>
          <div className="palettes">
            {(Object.keys(PALETTES) as PaletteId[]).map((id, i) => {
              const p = PALETTES[id];
              const on = prefs.palette === id;
              return (
                <label key={id} className={`palette ${on ? "palette--on" : ""}`}>
                  <input
                    ref={i === 0 ? first : undefined}
                    type="radio"
                    name="palette"
                    checked={on}
                    onChange={() => setPrefs({ palette: id })}
                  />
                  <span className="palette__name">{p.label}</span>
                  <span className="palette__desc">{p.description}</span>
                  <svg className="palette__swatches" viewBox="0 0 200 40" aria-hidden="true">
                    {FACTION_IDS.map((f, j) => (
                      <g key={f} transform={`translate(${25 + j * 50} 20)`}>
                        <path d={HULLS[f]} fill={p.faction[f]} stroke="#04060c" strokeWidth="1.5" transform="scale(1.1)" />
                        <MarkPath faction={f} size={3.6} y={-1} fill="#04060c" />
                      </g>
                    ))}
                  </svg>
                  <span className="sr-only">
                    {FACTION_IDS.map((f) => `${FACTIONS[f].short} ${p.faction[f]}`).join(", ")}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="display__group">
          <legend>Readability and motion</legend>
          <Toggle
            label="High contrast"
            hint="Brighter labels, lanes and borders. Turns off the CRT effects."
            checked={prefs.highContrast}
            onChange={(v) => setPrefs({ highContrast: v, crt: v ? false : prefs.crt })}
          />
          <Toggle
            label="Reduce motion"
            hint="Stops drifting, pulsing and twinkling. Fleets jump instead of flying."
            checked={prefs.reduceMotion}
            onChange={(v) => setPrefs({ reduceMotion: v })}
          />
          <Toggle
            label="CRT scanlines and film grain"
            hint="The retro screen texture. Turn it off for crisper text."
            checked={prefs.crt}
            onChange={(v) => setPrefs({ crt: v })}
          />
        </fieldset>

        <button className="btn btn--primary" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}

function Toggle(props: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <input type="checkbox" role="switch" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span className="toggle__track" aria-hidden="true">
        <span className="toggle__thumb" />
      </span>
      <span className="toggle__text">
        <span className="toggle__label">
          {props.label} <span className="toggle__state">{props.checked ? "On" : "Off"}</span>
        </span>
        <span className="toggle__hint">{props.hint}</span>
      </span>
    </label>
  );
}
