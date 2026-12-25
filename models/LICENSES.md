# Models used by smart search and People

They run on your own server. `models/build.py` in the RXShare repository makes these files from the originals.

| File | What it does | Origin | License |
|---|---|---|---|
| `clip-image.onnx`, `clip-text.onnx` | Match photos with words | [OpenCLIP](https://github.com/mlfoundations/open_clip) ViT-B/32, trained on LAION-400M, converted to ONNX with 8-bit weights | MIT |
| `vocabulary.txt.gz` | Splits text the way CLIP expects | [OpenAI CLIP](https://github.com/openai/CLIP), unchanged | MIT |
| `face-find.onnx` | Finds faces | [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet), unchanged | MIT |
| `face-read.onnx` | Tells faces apart | [SFace](https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface); same weights, no longer listed as inputs of the graph | Apache 2.0 |
