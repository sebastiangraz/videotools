# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["numpy", "onnxruntime", "opencv-python-headless"]
# ///
"""Paints a box out of a frame, as online removers do.

POST /?model=lama&box=x,y,w,h (or lama-2x, migan) with an image answers with the cleaned PNG. Prints the port
it listens on, and ends when stdin closes: with the dev server that started it.
"""
import functools, hashlib, os, pathlib, sys, threading, urllib.request
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

import cv2, numpy as np, onnxruntime as ort

FOLDER = pathlib.Path(sys.argv[1])
# File, where from and its SHA-256.
MODELS = {
    "lama": (
        "lama_fp32.onnx",
        "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx",
        "1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6",
    ),
    "migan": (
        "migan_pipeline_v2.onnx",
        "https://huggingface.co/andraniksargsyan/migan/resolve/main/migan_pipeline_v2.onnx",
        "6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b",
    ),
}
SIDE = 512  # the only size LaMa takes, and what MI-GAN was trained on
CONTEXT = 32  # px it sees around a box too long for that
SMOOTH = 5  # px across the median filter that wipes thin rings: a radius of 2
KEPT = 100  # cleaned frames, so flipping a setting back is instant


@functools.cache
def session(name):
    file, url, sha256 = MODELS[name]
    path = FOLDER / file
    if not path.exists():
        print(f"removal: downloading {url}", file=sys.stderr, flush=True)
        FOLDER.mkdir(parents=True, exist_ok=True)
        part = path.with_suffix(".part")
        urllib.request.urlretrieve(url, part)
        if hashlib.sha256(part.read_bytes()).hexdigest() != sha256:
            part.unlink()
            raise ValueError(f"{file} is not the expected download")
        part.rename(path)
    options = ort.SessionOptions()
    # Every core is slower than leaving a couple.
    options.intra_op_num_threads = max(1, (os.cpu_count() or 4) - 2)
    return ort.InferenceSession(path, options, providers=["CPUExecutionProvider"])


def lama(image, hole):
    inputs = {"image": image.astype(np.float32) / 255, "mask": hole.astype(np.float32)}
    return session("lama").run(None, inputs)[0]


def migan(image, hole):
    # Its mask is what to keep.
    return session("migan").run(None, {"image": image, "mask": (1 - hole) * 255})[0]


def clean(frame, box, model):
    if model == "lama-2x":
        frame = cv2.medianBlur(frame, SMOOTH)
    H, W = frame.shape[:2]
    x, y, w, h = box
    x0, y0, x1, y1 = max(0, x), max(0, y), min(W, x + w), min(H, y + h)
    side = max(SIDE, max(x1 - x0, y1 - y0) + 2 * CONTEXT)
    X = max(0, min(W - side, (x0 + x1 - side) // 2))
    Y = max(0, min(H - side, (y0 + y1 - side) // 2))
    window = frame[Y : Y + side, X : X + side]
    wh, ww = window.shape[:2]
    # A frame shorter than the window is mirrored out to it.
    seen = cv2.copyMakeBorder(window, 0, side - wh, 0, side - ww, cv2.BORDER_REFLECT)
    mask = np.zeros((side, side), np.uint8)
    mask[y0 - Y : y1 - Y, x0 - X : x1 - X] = 1
    small = cv2.resize(seen, (SIDE, SIDE), interpolation=cv2.INTER_AREA)
    hole = cv2.resize(mask, (SIDE, SIDE), interpolation=cv2.INTER_NEAREST)
    fill = migan if model == "migan" else lama
    filled = fill(small[..., ::-1].transpose(2, 0, 1)[None].copy(), hole[None, None])[0]
    filled = filled.transpose(1, 2, 0)[..., ::-1].clip(0, 255).astype(np.uint8)
    filled = cv2.resize(filled, (side, side), interpolation=cv2.INTER_CUBIC)[:wh, :ww]
    inside = mask[:wh, :ww] > 0
    window[inside] = filled[inside]
    return cv2.imencode(".png", frame)[1].tobytes()


class Handler(BaseHTTPRequestHandler):
    timeout = 10  # s without a byte: never stuck on one that stopped sending

    def do_POST(self):
        try:
            image = self.rfile.read(int(self.headers["Content-Length"]))
            query = parse_qs(urlparse(self.path).query)
            box = tuple(int(n) for n in query["box"][0].split(","))
            [model] = query["model"]
            key = (hashlib.sha256(image).digest(), box, model)
            body = cleaned.pop(key, None) or clean(
                cv2.imdecode(np.frombuffer(image, np.uint8), cv2.IMREAD_COLOR), box, model
            )
            cleaned[key] = body
            if len(cleaned) > KEPT:
                cleaned.popitem(last=False)
            status, kind = 200, "image/png"
        except Exception as error:
            status, kind, body = 500, "text/plain", repr(error).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except ConnectionError:
            pass  # The page moved on to newer settings.

    def log_message(self, *_):
        pass


def end_with_parent():
    sys.stdin.buffer.read()
    os._exit(0)


cleaned = OrderedDict()

if __name__ == "__main__":
    threading.Thread(target=end_with_parent, daemon=True).start()
    server = HTTPServer(("127.0.0.1", 0), Handler)
    print(server.server_port, flush=True)
    server.serve_forever()
