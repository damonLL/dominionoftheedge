# Accessibility

Four factions told apart by colour is the classic way to make a strategy game unplayable for colour-blind players. In Dominion of the Edge colour is never the only signal. Every faction has its own shape, every outcome has an icon or a line style, and the colours themselves were picked to stay distinct under the common types of colour blindness.

The settings live behind the **Display** button on the title screen, the setup screen and the top bar during a game.

## Shapes for every faction

| Faction | Mark | Ship hull |
|---|---|---|
| Solar Directorate | triangle | delta wing |
| Cobalt Republic | diamond | winged diamond |
| Viridian Collective | hexagon | seed pod |
| Ultraviolet Syndicate | crescent | forked |

The mark appears next to the faction's name everywhere: the standings in the top bar, the orders panel, the round report and the end screen. Fleets on the map use the hull shape with the mark cut into it, and every world a faction holds gets a small badge with its mark. You can play a whole game in greyscale and still know whose fleet is whose.

## Outcomes that don't rely on colour

Each round report line starts with an icon:

| Icon | Meaning |
|---|---|
| ✓ | A gain: a captured world, a new fleet or a victory |
| ✕ | A loss: a destroyed fleet or an eliminated faction |
| ! | A setback: a move that failed, or a fleet disbanded for lack of supply |
| → | A fleet that moved |

On the map, order lines change style as well as colour. While you give orders, moves are dashed arrows, supports are dotted lines and holds show a shield. After the round resolves, a move that succeeded becomes a solid arrow, a move that bounced becomes a short-dashed line with a ✕ on it, and a support that was cut also gets a ✕. In the Signal log each request shows ✓ or ✕ next to its status code.

## Palettes

| Palette | Solar | Cobalt | Viridian | Ultraviolet | Warnings | Best for |
|---|---|---|---|---|---|---|
| Standard (default) | `#fe6100` | `#66ccee` | `#c8f560` | `#9d7bff` | `#ff8fab` | Everyone, including all three common types |
| Red-green | `#fe6100` | `#9ad1ff` | `#c8f560` | `#9d7bff` | `#ff1f8e` | Protanopia and deuteranopia |
| Blue-yellow | `#ffb000` | `#9ad1ff` | `#009e73` | `#ee3377` | `#ff3df2` | Tritanopia |

The colours were chosen by simulating each type of colour blindness with the Machado, Oliveira and Fernandes (2009) model at full severity and measuring how far apart the four faction colours are in OKLab, a colour space where distance tracks how different two colours look. The table shows the closest pair in each palette, as OKLab distance multiplied by 100. Higher numbers are easier to tell apart.

| Palette | Normal vision | Protanopia | Deuteranopia | Tritanopia |
|---|---|---|---|---|
| Unadjusted colours (for comparison) | 17.1 | 7.9 | 0.4 | 7.1 |
| Standard | 21.9 | 20.5 | 16.3 | 16.1 |
| Red-green | 21.9 | 22.4 | 19.7 | 10.9 |
| Blue-yellow | 25.7 | 15.3 | 3.1 | 20.6 |

The unadjusted colours put two factions at 0.4 under deuteranopia, which is effectively the same colour. The standard palette keeps every pair above 16 for every type, so most players never need to change it. Each alternative is tuned for one type and gives up some distance on another, which is why Blue-yellow scores low for deuteranopia. Every faction colour has at least 5:1 contrast against the game's near-black background.

The painted faction emblems use the standard colours. With another palette selected, the game draws the emblems as flat SVG shapes in that palette instead, so the emblem always matches the colour on the map.

## Other settings

| Setting | What it does | Default |
|---|---|---|
| High contrast | Brightens secondary text and borders, and makes panels solid instead of see-through. | On if your system asks for more contrast (`prefers-contrast: more`) |
| Reduce motion | Stops animations and transitions, such as fleets gliding between systems and pulsing map effects. | On if your system asks for reduced motion (`prefers-reduced-motion: reduce`) |
| CRT effects | Film grain and scanlines over the whole screen. | On, unless your system asks for more contrast |

Settings are saved in the browser's local storage under `doe:prefs`. They're applied as `data-palette`, `data-contrast`, `data-motion` and `data-crt` attributes on the `<html>` element, plus CSS custom properties for the faction colours, so every part of the interface follows them without extra code.

## Keyboard

| Key | Where | What it does |
|---|---|---|
| Tab, then Enter or Space | Star map | Focus a system and select it, the same as clicking |
| H | Orders, with a fleet selected | Hold |
| S | Orders, with a fleet selected | Support |
| Esc | Orders | Cancel the current selection |
| Esc | Any dialog | Close it |
| Arrow keys, Home, End | Field manual | Move between chapters |

Every system on the map has a label that names it and says who holds it, and the standings in the top bar read out each faction's world count, so a screen reader can follow the state of the game.

## Where the code is

- [`src/prefs.ts`](../src/prefs.ts) has the palettes and the saved settings.
- [`src/components/FactionMark.tsx`](../src/components/FactionMark.tsx) has the marks and hull shapes.
- [`src/components/DisplaySettings.tsx`](../src/components/DisplaySettings.tsx) is the settings dialog.
- [`src/styles.css`](../src/styles.css) has the high-contrast, reduced-motion and CRT rules near the end of the file.
