# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["numpy", "onnxruntime", "opencv-python-headless"]
# ///
"""Scores marked frames, and what each remover makes of them, for scripts/smoke/rings.mjs.

score.py <models folder> <jobs.json>: prints a line of JSON per job, in order.
Every score is a mean colour difference (Lab, 1 is about the least one sees),
the frames first blurred about as much as the eye does.
"""
import hashlib, json, pathlib, sys

import cv2, numpy as np

import lama

MODELS = ["lama", "lama-2x", "migan"]
FILLS = lama.FOLDER / "fills"
# Blur of lightness and of colour, sigma in px on a 1080 frame.
EYE = (0.8, 2.0)
SHOWS = 0.5  # colour difference, averaged over lines and gaps, that counts as covered
TILE = 300  # px, a sheet's tiles


def seen(frame):
    scale = min(frame.shape[:2]) / 1080
    lab = cv2.cvtColor(frame.astype(np.float32) / 255, cv2.COLOR_BGR2LAB)
    blurred = [cv2.GaussianBlur(lab[..., c], (0, 0), EYE[c > 0] * scale) for c in range(3)]
    return np.dstack(blurred)


def difference(a, b):
    return np.linalg.norm(seen(a) - seen(b), axis=2)


def removed(frame, box, model):
    """lama.clean, its fill kept on disk: only new pictures take a model's time."""
    x, y, w, h = box
    code = pathlib.Path(lama.__file__).read_bytes()
    key = hashlib.sha256(code + repr((frame.shape, box, model)).encode() + frame.tobytes())
    file = FILLS / f"{key.hexdigest()}.png"
    fill = cv2.imread(str(file)) if file.exists() else None
    if fill is None:
        png = lama.clean(frame.copy(), box, model)
        fill = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_COLOR)[y : y + h, x : x + w]
        FILLS.mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(file), fill)
    out = cv2.medianBlur(frame, lama.SMOOTH) if model == "lama-2x" else frame.copy()
    out[y : y + h, x : x + w] = fill
    return out


def tile(frame, box):
    """The box and as much again around it."""
    x, y, w, h = box
    side = min(2 * max(w, h), *frame.shape[:2])
    X = max(0, min(frame.shape[1] - side, x + (w - side) // 2))
    Y = max(0, min(frame.shape[0] - side, y + (h - side) // 2))
    return cv2.resize(frame[Y : Y + side, X : X + side], (TILE, TILE), interpolation=cv2.INTER_AREA)


def main():
    jobs = json.loads(pathlib.Path(sys.argv[2]).read_text())
    sheets = {}
    for job in jobs:
        unmarked, plain, marked = (cv2.imread(job[k]) for k in ("unmarked", "plain", "marked"))
        H, W = unmarked.shape[:2]
        x, y, w, h = job["box"]
        x0, y0 = max(0, x), max(0, y)
        box = (x0, y0, min(W, x + w) - x0, min(H, y + h) - y0)
        inside = np.zeros((H, W), bool)
        inside[y0 : y0 + box[3], x0 : x0 + box[2]] = True
        cleaned = {model: removed(marked, box, model) for model in MODELS}
        left = {model: difference(frame, unmarked) for model, frame in cleaned.items()}
        rings = difference(marked, plain)
        # The lines and their gaps as one.
        around = cv2.GaussianBlur(rings, (0, 0), 6 * min(H, W) / 1080)
        scores = {
            "visible": rings[~inside].mean(),
            "covered": 100 * (around > SHOWS)[~inside].mean(),
            **{model: left[model][inside].mean() for model in MODELS},
            "smoothed": left["lama-2x"][~inside].mean(),
        }
        row = np.hstack([tile(frame, box) for frame in (unmarked, marked, *cleaned.values())])
        rows = sheets.setdefault(job["sheet"], [])
        rows.append(row)
        # Rewritten as it grows, so a run stopped early still has one.
        cv2.imwrite(job["sheet"], np.vstack(rows))
        print(json.dumps({k: float(v) for k, v in scores.items()}), flush=True)


main()
