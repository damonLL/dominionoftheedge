# Dominion of the Edge: art brief

This file describes every painted image in the game and why it looks the way it does. The prompts that were actually sent are in [`prompts.json`](prompts.json), and every generated image, including the rejected ones, is logged in [`generated.json`](generated.json).

## The pipeline

1. `node scripts/generate-art.mjs` generates the images with Workers AI (FLUX.2 [dev], `@cf/black-forest-labs/flux-2-dev`) from `art/prompts.json` and saves them to `art/raw/`. It needs `CF_ACCOUNT_ID` and `CF_WORKERS_AI_TOKEN` in the environment. Use `--only name1,name2` to redo specific images, `--seed N` and `--suffix -v2` for alternate takes, and `--force` to overwrite. Run it as a single process with `--concurrency`, because two processes at once overwrite each other's entries in `generated.json`.
2. `npm run art` crops, resizes and converts everything in `art/raw/` to WebP in `src/assets/art/`. Those WebP files are committed. The raw files aren't, and files ending in `-alt` or `-ref`, or kept in `art/raw/rejected/` and `art/raw/alternates/`, are skipped.
3. `node scripts/contact-sheet.mjs --open` builds `art/contact-sheet.html`, a single self-contained page with every image, its prompt and settings, and the reason for any rejection.

FLUX returns JPEG, so the files in `art/raw/` are `.jpg` even where the tables below say `.png`. The build script only cares about the name before the extension. Any image that's missing falls back to procedural art drawn in code.

## How to keep the set consistent

1. Generate `00-style-anchor` first. Make a few versions and pick the best one.
2. `generate-art.mjs` adds the style block named in each entry's `style` field and the negative block to every prompt, so the prompts in `prompts.json` describe only the subject.
3. Use the anchor as a reference image for scenes and most planets. On some planets FLUX copied the anchor's sun and light beams and pushed the disc off centre, so the planet prompts describe the lighting in words and say the light source isn't visible, and `planet-molten` and `planet-ice` are generated without the reference.
4. Don't add text. Image models garble lettering, so the game draws all titles, names and labels itself.

## Style block (`styles.full` in prompts.json)

> Retro-futurist science-fiction illustration in the style of 1970s and early 1980s paperback covers and space-program concept art. Airbrushed gradients, soft painterly texture, visible film grain, gentle bloom around light sources. Palette: deep navy-black space, warm amber, burnt orange, rust red, muted teal and cream. Chunky, geometric hardware. Bold horizontal stripe bands in orange, amber and rust as a recurring graphic motif. Cinematic and atmospheric, not photorealistic.

## Negative block (`negative` in prompts.json)

> No text, letters, numbers, logos, watermarks, signatures, borders, frames or user-interface elements. Not photorealistic, not a glossy modern 3D render, no heavy lens flares.

## Faction colours

| Faction | Colour | In-game hex | Feel |
|---|---|---|---|
| Solar Directorate | burnt orange / amber | `#fe6100` | bureaucratic sun-empire, brass and heat |
| Cobalt Republic | cobalt / ice blue | `#66ccee` | disciplined naval republic, cold and precise |
| Viridian Collective | jade / bioluminescent green | `#c8f560` | patient biotech commune, organic shapes |
| Ultraviolet Syndicate | violet / magenta | `#9d7bff` | secretive trade cartel, shadows and prisms |

The hex values are the game's standard palette, chosen so the factions stay distinguishable under colour blindness (see [docs/accessibility.md](../docs/accessibility.md)). The paintings only need to be in the right colour family. The game never relies on the art to tell factions apart.

---

## Batch 1: Chapter 0 user interface

### `00-style-anchor.png` (16:9, at least 1920 px wide)

This image is also the title-screen background.

> A vast retro-futurist space vista. In the lower right, the curved horizon of a huge amber-and-rust gas giant. In the centre distance, a glowing ring-shaped cosmic anomaly in orange and amber, like a doorway at the edge of the galaxy. Four small fleets of chunky geometric starships approach it from different directions, each trailing a faint coloured exhaust: orange, ice blue, jade green and violet. Bold horizontal stripe bands of orange, amber and rust cut across the lower third of the sky like a 1970s book-cover design. Keep the left 40% of the image calm and dark (deep navy-black with faint nebula) so a title can sit on it. [style block] [negative block]

### `01-map-backdrop.png` (1920 x 1488, close to the map's 1280 x 1000 shape)

The star map is drawn on top of this, so it must be dark, quiet and low-contrast.

> A very dark, low-contrast deep-space backdrop for a strategy-game map. Faint wisps of nebula: rusty orange in the upper-left corner, teal-blue in the upper-right, green in the lower-left, violet in the lower-right, fading to near-black navy in the centre with a subtle warm glow at the exact centre. Very few stars and no bright points of light. No planets, no ships, no objects. Even, calm, almost a texture. [style block] [negative block]

### Planets (square, at least 1024 px)

Use this template for every planet and swap in the description:

> A single [DESCRIPTION] planet, perfectly centred, the full disc visible and filling about 88% of a square frame. Lit from the upper left, with a soft shadow on the lower right and a thin glowing atmospheric rim. Pure black background. No stars, no moons, no rings. [style block] [negative block]

| File | Description to insert |
|---|---|
| `planet-molten.png` | molten volcanic world, glowing orange lava rivers on a dark crust, amber haze (Solar capital) |
| `planet-ocean.png` | deep blue ocean world with swirling white storm bands and a cobalt atmosphere (Cobalt capital) |
| `planet-jungle.png` | lush jungle world with jade-green continents, misty rivers and a green bioluminescent glow on the night side (Viridian capital) |
| `planet-crystal.png` | dark crystalline world with faceted violet and magenta crystal plains catching the light (Ultraviolet capital) |
| `planet-ice.png` | frozen ice world, pale cream and teal glaciers, cracked surface |
| `planet-desert.png` | rust-red desert world with dune seas and canyon scars |
| `planet-gas.png` | banded gas giant in cream, amber and rust stripes with one large storm eye |
| `planet-barren.png` | grey cratered barren moon-like world with faint teal mineral streaks |

### `nexus-edge.png` (square, at least 1024 px)

This is "The Edge", the contested centre of the map.

> A glowing ring-shaped cosmic anomaly seen face-on: a circular rift in space with a bright amber-orange rim, inner swirling light fading into a deep dark centre, fine arcs of energy orbiting it. Perfectly centred, filling about 80% of a square frame. Pure black background. [style block] [negative block]

### Faction emblems (square, at least 1024 px)

Template:

> A bold insignia for a spacefaring faction, designed like a 1970s space-program mission patch with no text: [MOTIF]. Flat shapes in two or three colours: [COLOUR] and cream on deep navy. Symmetrical, crisp edges, readable when shrunk to 64 pixels. Centred on a pure black background. [negative block]

| File | Motif | Colour |
|---|---|---|
| `emblem-solar.png` | a stylised sun with sharp chevron rays above a horizon line | burnt orange and amber |
| `emblem-cobalt.png` | an upright diamond crystal inside a ring, with two swept wings | cobalt and ice blue |
| `emblem-viridian.png` | a seed or leaf shape unfolding into a spiral, inside a hexagon | jade green |
| `emblem-ultraviolet.png` | a stylised eye whose pupil is a prism, inside a crescent | violet and magenta |

---

## Batch 2: portraits, patches and end screens

### Commander portraits (4:5 portrait, at least 1024 x 1280)

They appear on the pass-and-play handoff screen, and Chapter 4 will use them as the faces of the AI negotiators. Template:

> Head-and-shoulders portrait of [CHARACTER], three-quarter view, looking slightly past the viewer. Dramatic rim light in [COLOUR], dark softly lit background with a faint horizontal stripe motif. Painted like a 1970s science-fiction paperback cover. [style block] [negative block]

| File | Character | Colour |
|---|---|---|
| `commander-solar.png` | Director of the Solar Directorate: a composed woman in her fifties with close-cropped silver hair, high-collared amber uniform with brass insignia | warm orange sunlight |
| `commander-cobalt.png` | Admiral of the Cobalt Republic: a stern man in his forties with a trimmed dark beard, navy-blue naval uniform with cobalt piping | cold blue |
| `commander-viridian.png` | Speaker of the Viridian Collective: a calm, serene person with fine bioluminescent patterns along the jaw, hooded jade flight suit | soft green bioluminescence |
| `commander-ultraviolet.png` | The Broker of the Ultraviolet Syndicate: a lean androgynous person whose gender is deliberately ambiguous, short tousled undercut, angular jaw with soft features, no makeup or facial hair, sleek violet visor, high-collared violet coat. Avoid a bob haircut: the model reads it as a woman. | violet and magenta |

### Chapter mission patches (square, at least 1024 px)

Each chapter of the learning guide gets a patch. They're used in the in-game field manual and the chapter list in the Signal log. Template:

> An embroidered circular mission patch with a stitched border, in the style of a 1970s space-program patch, no text: [SCENE]. Navy, cream, amber and burnt orange thread with horizontal stripe bands. Centred on a pure black background. [negative block]

| File | Chapter | Scene |
|---|---|---|
| `patch-00-launch.png` | Workers and static assets | a single starship launching from a planet's horizon on a bright arcing contrail |
| `patch-01-station.png` | Durable Objects | a lone orbital station holding a glowing core, with orbit rings locked around it |
| `patch-02-archive.png` | D1, KV and Turnstile | an archive satellite with stacked data rings and a shield in front |
| `patch-03-relay.png` | Alarms, email, Queues and R2 | an hourglass-shaped relay beacon sending signal waves across space |
| `patch-04-navigator.png` | AI players | an android navigator's helmet with a constellation reflected in the visor |
| `patch-05-citadel.png` | Workflows, analytics and Access | a fortified citadel gate with fleets lined up in a tournament-bracket formation |

### End screens (16:9, at least 1920 px wide)

Keep the lower-middle third calmer so a headline can sit there.

| File | Prompt (add style and negative blocks) |
|---|---|
| `victory-solar.png` | A triumphant Solar Directorate fleet of chunky orange-and-brass starships arrayed above the glowing amber ring anomaly, banners of light, sunrise over a planet's horizon. |
| `victory-cobalt.png` | A disciplined Cobalt Republic fleet of sleek blue starships in perfect formation above the glowing ring anomaly, cold blue light on an icy planet's horizon. |
| `victory-viridian.png` | A Viridian Collective fleet of organic, seed-shaped green starships drifting around the ring anomaly, bioluminescent trails like vines. |
| `victory-ultraviolet.png` | Ultraviolet Syndicate ships emerging from shadow around the ring anomaly, violet and magenta light glinting off angular hulls. |
| `draw.png` | Four fleets in orange, blue, green and violet holding position around the ring anomaly in an uneasy standoff, none advancing. |

---

## Technical requirements

- Format: JPEG from FLUX is fine. PNG and WebP also work. Bigger is fine because the build script resizes. FLUX allows up to 1920 px per side.
- Backgrounds: FLUX can't make transparent backgrounds, so ask for pure black. Planets are clipped to a circle, and emblems and patches are drawn with a screen blend, so black disappears in the game.
- Framing: keep planets, the nexus and emblems centred with a small margin. They're cropped to a circle in the game.
- Reference images, when used, must be no larger than 512 px on each side. `00-style-anchor-ref.png` is a 512 x 288 copy of the anchor for this.
- Delivery: files go in `art/raw/` with the filenames above. Anything missing falls back to the procedural art already in the game.
