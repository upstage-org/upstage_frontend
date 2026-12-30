# Local changes to meSpeak 2.0.7

meSpeak 2.0.7 (2020-04-23) is the last upstream release
(https://www.masswerk.at/mespeak/). These files are vendored and carry
UpStage changes (GPL, like upstream):

- `mespeak-core.js`: the `optionFiles` table (eSpeak "variant" voice files,
  plain text) has extra entries: `whisperm`, `robot`, `child`, `giant`,
  `elder`, `cave`, `alien`. Upstream entries are unchanged.
- `mespeak.js`: `coreName` carries `?v=upstage-N` so browsers fetch the
  changed core. `index.html` loads `mespeak.js?v=upstage-N` for the same
  reason. Bump N in both places whenever either file changes.

Labels, the picker order and the list of retired entries live in
`src/services/speech/voice.ts`.

After changing a voice or variant run `pnpm test:voices`: it renders every
voice and variant on offer with this library in Chromium and measures the
audio (no backend and no sound card needed).
