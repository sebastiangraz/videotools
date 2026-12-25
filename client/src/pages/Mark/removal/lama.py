# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = ["numpy", "onnxruntime", "opencv-python-headless"]
# ///
"""Paints a box out of a frame with LaMa, as online removers do.

POST /?box=x,y,w,h with an image answers with the cleaned PNG. Prints the port
it listens on, and ends when stdin closes: with the dev server that started it.
"""
import hashlib, os, pathlib, sys, threading, urllib.request
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

import cv2, numpy as np, onnxruntime as ort

MODEL = pathlib.Path(sys.argv[1]) / "lama_fp32.onnx"
URL = "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx"
SHA256 = "1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6"
SIDE = 512  # the only size the model takes
CONTEXT = 32  # px it sees around a box too long for that
KEPT = 100  # cleaned frames, so flipping a setting back is instant


def load():
    if not MODEL.exists():
        print(f"removal: downloading LaMa (208 MB) to {MODEL}", file=sys.stderr, flush=True)
        MODEL.parent.mkdir(parents=True, exist_ok=True)
        part = MODEL.with_suffix(".part")
        urllib.request.urlretrieve(URL, part)
        if hashlib.sha256(part.read_bytes()).hexdigest() != SHA256:
            part.unlink()
            raise SystemExit("removal: the LaMa download is not the expected file")
        part.rename(MODEL)
    options = ort.SessionOptions()
    # Every core is slower than leaving a couple.
    options.intra_op_num_threads = max(1, (os.cpu_count() or 4) - 2)
    return ort.InferenceSession(MODEL, options, providers=["CPUExecutionProvider"])


def clean(frame, box):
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
    [filled] = session.run(
        None,
        {
            "image": small[..., ::-1].transpose(2, 0, 1)[None].astype(np.float32) / 255,
            "mask": hole[None, None].astype(np.float32),
        },
    )
    filled = filled[0].transpose(1, 2, 0)[..., ::-1].clip(0, 255).astype(np.uint8)
    filled = cv2.resize(filled, (side, side), interpolation=cv2.INTER_CUBIC)[:wh, :ww]
    inside = mask[:wh, :ww] > 0
    window[inside] = filled[inside]
    return cv2.imencode(".png", frame)[1].tobytes()


class Handler(BaseHTTPRequestHandler):
    timeout = 10  # s without a byte: never stuck on one that stopped sending

    def do_POST(self):
        try:
            image = self.rfile.read(int(self.headers["Content-Length"]))
            box = tuple(int(n) for n in parse_qs(urlparse(self.path).query)["box"][0].split(","))
            key = (hashlib.sha256(image).digest(), box)
            body = cleaned.pop(key, None) or clean(
                cv2.imdecode(np.frombuffer(image, np.uint8), cv2.IMREAD_COLOR), box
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


threading.Thread(target=end_with_parent, daemon=True).start()
session = load()
cleaned = OrderedDict()
server = HTTPServer(("127.0.0.1", 0), Handler)
print(server.server_port, flush=True)
server.serve_forever()
