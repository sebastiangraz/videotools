# Simulated removal

Paints the mark out of Mark's preview frames the way online removers do with a
drawn box, to tune Fortify without uploading anything. Dev server only: Mark,
Shift+D, "Simulate removal". Needs [uv](https://docs.astral.sh/uv/); the first
run downloads the model (208 MB) to `.smoke/removal/`.

- `useRemoval.ts` boxes the logo in each frame and asks for it cleaned.
- `plugin.ts` serves `/__removal` from Vite, starting `lama.py` when first asked.
- `lama.py` fills the box with LaMa, in a 512px window at full resolution. That
  matched logoremover.ai's results on the same clips (2026-12-25) far better
  than a wider, scaled down window. It takes about 1.5s a frame.

Each frame is filled on its own, and the box is always the logo's plus 1.5% of
the frame's short side, so brushed masks and removers that borrow from other
frames are not covered.

To take it out: delete this folder and every line that mentions `removal` in
`client/vite.config.ts`, `Mark.tsx` and `useMarkPreview.ts`.
