# Simulated removal

Paints the mark out of Mark's preview frames the way online removers do with a
drawn box, to tune Fortify without uploading anything. Dev server only: Mark,
Shift+D, "Simulate removal". Needs [uv](https://docs.astral.sh/uv/); the first
use of a model downloads it to `.smoke/removal/`.

- **LaMa** (208 MB): the closest to logoremover.ai. About 1.5s a frame.
- **LaMa-2x**: the frame smoothed with a median filter, then LaMa. Gets past thin
  rings, for a softer picture.
- **MI-GAN** (28 MB): a small, quick model. About 0.2s a frame.

- `useRemoval.ts` boxes the logo in each frame and asks for it cleaned.
- `plugin.ts` serves `/__removal` from Vite, starting `lama.py` when first asked.
- `lama.py` fills the box in a 512px window at full resolution. With LaMa that
  matched logoremover.ai's results on the same clips (2026-12-25) far better
  than a wider, scaled down window.
- `score.py` scores Fortify settings for `bun run smoke <name> rings`
  (`scripts/smoke/rings.mjs`), keeping every fill in `.smoke/removal/fills/`.

Each frame is filled on its own, and the box is always the logo's plus 1.5% of
the frame's short side, so brushed masks and removers that borrow from other
frames are not covered.

To take it out: delete this folder and every line that mentions `remov` in
`client/vite.config.ts`, `Mark.tsx` and `useMarkPreview.ts`, and the `rings`
suite in `scripts/smoke/`.
