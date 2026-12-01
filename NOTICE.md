# Third-party asset notice

## CC0 GIMP brush tips

This application bundles 144 public-domain brush tips converted from
[vascoalexander/gimp-brush-collection](https://github.com/vascoalexander/gimp-brush-collection)
by Vasco Alexander Basque. The upstream collection is dedicated to the public
domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

The `.gbr` files were parsed, downsampled, and converted to grayscale PNG stamp
images by `scripts/import-gimp-brushes.mjs`. Run `npm run import:brushes` to
regenerate the bundled tips and `src/cc0Brushes.generated.ts`.

## CC0 Krita brush presets

This application also bundles 37 painting presets converted from
[David Revoy's Krita brushes 2025-01 bundle](https://www.davidrevoy.com/article1060/krita-brushes-2025-01-bundle).
The brush presets and their embedded tip images are dedicated to the public
domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

`scripts/import-krita-brushes.mjs` reads the `.kpp` preset XML, maps its size,
spacing, opacity, flow, texture, and dynamics to this app's brush engine, and
converts the embedded tip images to grayscale PNG masks. Run
`npm run import:krita` to regenerate `src/kritaBrushes.generated.ts` and the
tips under `src/assets/brushes/krita/`.

Both CC0 sets appear together in the brush picker. Exact duplicate presets are
deduplicated when the brush library loads.

## Built-in Basic Pen

The two “Basic Pen” presets are generated directly in `src/brushes.ts` from this
application's own brush engine. They contain no third-party artwork and need no
external attribution.

## Handwritten UI fonts

Simple Mode uses two fonts from Google Fonts, both licensed under the SIL Open
Font License 1.1:

- **Balsamiq Sans** by Balsamiq Studios — `public/fonts/BalsamiqSans-Regular.ttf`
  and `BalsamiqSans-Bold.ttf` (see `public/fonts/OFL-BalsamiqSans.txt`).
- **Amatic SC** by Vernon Adams, Ben Nathan, and Thomas Jockin —
  `public/fonts/AmaticSC-Bold.ttf` (see `public/fonts/OFL-AmaticSC.txt`).

The fonts are used for the hand-drawn Simple Mode interface. No app-specific
artwork, textures, mascots, or other assets from third-party apps are bundled.

No proprietary or closed-source application assets are included.
