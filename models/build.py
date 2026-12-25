"""Builds the model files for smart search and People from their official sources.

    pip install -r requirements.txt && python build.py out

CI does this once per version and keeps the result as ghcr.io/rexsystems/rxshare:models-N, which the Dockerfile copies
into the app's image. After a change here, raise the number in the Dockerfile and in .github/workflows/docker.yml.
"""
import gzip
import hashlib
import json
import os
import shutil
import sys
import urllib.request

import numpy as np
import onnx
import onnxruntime as ort
import open_clip
import torch
from onnxruntime.quantization import QuantType, quantize_dynamic
from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer

ZOO = "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models"
SOURCES = {
    # OpenCLIP ViT-B/32 trained on LAION-400M, MIT
    "clip.pt": ("https://github.com/mlfoundations/open_clip/releases/download/v0.2-weights/vit_b_32-quickgelu-laion400m_e32-46683a32.pt",
                "46683a32721d5c68911153698992361285d20ca690bb4f317c11e45c03d798fa"),
    # YuNet, MIT, and SFace, Apache 2.0
    "yunet.onnx": (f"{ZOO}/face_detection_yunet/face_detection_yunet_2023mar.onnx", "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"),
    "sface.onnx": (f"{ZOO}/face_recognition_sface/face_recognition_sface_2021dec.onnx", "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"),
}


def sha256(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def fetch(name, work):
    url, expected = SOURCES[name]
    path = os.path.join(work, name)
    if not os.path.exists(path):
        urllib.request.urlretrieve(url, path)
    if sha256(path) != expected:
        sys.exit(f"{name} is not the file this script was written for")
    return path


class Encoder(torch.nn.Module):
    def __init__(self, model, kind):
        super().__init__()
        self.model = model
        self.kind = kind

    def forward(self, x):
        vector = self.model.encode_text(x) if self.kind == "text" else self.model.encode_image(x)
        return torch.nn.functional.normalize(vector, dim=-1)


def convert(encoder, example, name, work, out):
    """To ONNX with 8-bit weights: a quarter of the size. Block-wise, because whole-matrix quantization lost a fifth of the right answers."""
    full, small, done = (os.path.join(work, f"{name}-{step}.onnx") for step in ("full", "small", "done"))
    torch.onnx.export(encoder, (example,), full, input_names=["input"], output_names=["vector"], opset_version=17, dynamo=False)
    quantizer = MatMulNBitsQuantizer(onnx.load(full), bits=8, block_size=64, is_symmetric=True, accuracy_level=4)
    quantizer.process()
    quantizer.model.save_model_to_file(small, False)
    if example.dtype == torch.int64:  # most of the text model is its word table
        quantize_dynamic(small, done, weight_type=QuantType.QInt8, op_types_to_quantize=["Gather"], per_channel=False)
        small = done
    shutil.copy(small, os.path.join(out, f"{name}.onnx"))

    with torch.no_grad():
        wanted = encoder(example).numpy()
    got = ort.InferenceSession(os.path.join(out, f"{name}.onnx")).run(None, {"input": example.numpy()})[0]
    agreement = float((wanted * got).sum() / np.linalg.norm(wanted) / np.linalg.norm(got))
    print(f"{name}: agreement with the original {agreement:.4f}")
    if agreement < 0.99:
        sys.exit("The converted model gives different answers")


def main(out):
    work = f"{out}-work"
    os.makedirs(out, exist_ok=True)
    os.makedirs(work, exist_ok=True)

    # The checkpoint is in an old format that torch only opens with weights_only=False, which can run code. The
    # checksum above makes sure it is the published file, and that one holds nothing but tensors.
    weights = os.path.join(work, "weights.pt")
    torch.save(torch.load(fetch("clip.pt", work), map_location="cpu", weights_only=False), weights)
    model = open_clip.create_model("ViT-B-32-quickgelu", pretrained=weights).eval()
    words = open_clip.get_tokenizer("ViT-B-32-quickgelu")(["a photo of a dog on the beach"])
    torch.manual_seed(1)
    convert(Encoder(model, "image"), torch.randn(1, 3, 224, 224), "clip-image", work, out)
    convert(Encoder(model, "text"), words, "clip-text", work, out)
    vocabulary = os.path.join(os.path.dirname(open_clip.__file__), "bpe_simple_vocab_16e6.txt.gz")
    gzip.open(vocabulary).read(1)
    shutil.copy(vocabulary, os.path.join(out, "vocabulary.txt.gz"))

    shutil.copy(fetch("yunet.onnx", work), os.path.join(out, "face-find.onnx"))
    # SFace lists its weights as inputs too, which keeps the runtime from optimizing it
    sface = onnx.load(fetch("sface.onnx", work))
    held = {i.name for i in sface.graph.initializer}
    inputs = [i for i in sface.graph.input if i.name not in held]
    del sface.graph.input[:]
    sface.graph.input.extend(inputs)
    onnx.save(sface, os.path.join(out, "face-read.onnx"))

    files = sorted(f for f in os.listdir(out) if f.endswith((".onnx", ".gz")))
    manifest = [{"name": f, "bytes": os.path.getsize(os.path.join(out, f)), "sha256": sha256(os.path.join(out, f))} for f in files]
    with open(os.path.join(out, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    shutil.copy(os.path.join(os.path.dirname(os.path.abspath(__file__)), "LICENSES.md"), out)
    print(json.dumps(manifest, indent=2))


main(sys.argv[1] if len(sys.argv) > 1 else "out")
