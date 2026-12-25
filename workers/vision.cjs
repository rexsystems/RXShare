// Looks at photos, in a thread of its own: finds and describes faces, and turns pictures and search words into vectors
// that lie close together when they mean the same. Everything runs on this machine. Used by app/.server/ai/vision.ts.
const { parentPort, workerData } = require("worker_threads");
const path = require("path");
const sharp = require("sharp");
const ort = require("onnxruntime-node");

sharp.cache(false);
const sessions = {};
/** Models load on first use, so a server that only searches never reads the ones for photos */
const session = (name) => (sessions[name] ??= ort.InferenceSession.create(path.join(workerData.models, `${name}.onnx`), {
  intraOpNumThreads: workerData.threads, graphOptimizationLevel: "all", enableCpuMemArena: false, logSeverityLevel: 3,
}));
const run = async (name, type, data, dims) => { const s = await session(name); return s.run({ [s.inputNames[0]]: new ort.Tensor(type, data, dims) }); };

/** Unit vector as signed bytes: a quarter of the size, and the difference to floats does not show in the results */
function pack(vector) {
  let length = 0;
  for (const v of vector) length += v * v;
  length = Math.sqrt(length) || 1;
  let max = 0;
  for (const v of vector) max = Math.max(max, Math.abs(v / length));
  const out = new Int8Array(vector.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.round((vector[i] / length / max) * 127);
  return out;
}

// ---- Pictures and words (CLIP ViT-B/32)

const MEAN = [0.48145466, 0.4578275, 0.40821073];
const STD = [0.26862954, 0.26130258, 0.27577711];

async function describe(image) {
  // The whole picture squeezed into a square, not its middle: what is at the edges counts too
  const px = await image.clone().resize(224, 224, { fit: "fill", kernel: "cubic" }).raw().toBuffer();
  const input = new Float32Array(3 * 224 * 224);
  for (let i = 0, n = 224 * 224; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = (px[i * 3 + c] / 255 - MEAN[c]) / STD[c];
  return pack((await run("clip-image", "float32", input, [1, 3, 224, 224])).vector.data);
}

const readText = async (tokens) => pack((await run("clip-text", "int64", BigInt64Array.from(tokens, BigInt), [1, 77])).vector.data);

// ---- Faces (YuNet finds them, SFace describes them)

const SIDE = 640;
const clamp01 = (v) => Math.min(Math.max(v, 0), 1);

/** Boxes as [x, y, w, h] and the points of both eyes, the nose and the corners of the mouth, in pixels of a 640 px square */
function readDetections(out, threshold) {
  const found = [];
  for (const stride of [8, 16, 32]) {
    const cols = SIDE / stride;
    const [cls, obj, box, kps] = ["cls", "obj", "bbox", "kps"].map((k) => out[`${k}_${stride}`].data);
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(clamp01(cls[i]) * clamp01(obj[i]));
      if (score < threshold) continue;
      const [col, row] = [i % cols, Math.floor(i / cols)];
      const [w, h] = [Math.exp(box[i * 4 + 2]) * stride, Math.exp(box[i * 4 + 3]) * stride];
      const points = [];
      for (let p = 0; p < 5; p++) points.push([(kps[i * 10 + p * 2] + col) * stride, (kps[i * 10 + p * 2 + 1] + row) * stride]);
      found.push({ score, x: (col + box[i * 4]) * stride - w / 2, y: (row + box[i * 4 + 1]) * stride - h / 2, w, h, points });
    }
  }
  found.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const f of found) {
    const overlaps = kept.some((k) => {
      const w = Math.min(f.x + f.w, k.x + k.w) - Math.max(f.x, k.x);
      const h = Math.min(f.y + f.h, k.y + k.h) - Math.max(f.y, k.y);
      return w > 0 && h > 0 && (w * h) / (f.w * f.h + k.w * k.h - w * h) > 0.3;
    });
    if (!overlaps) kept.push(f);
  }
  return kept;
}

/** Where SFace expects the five points in its 112 px square */
const TEMPLATE = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

/** Rotation, scale and shift that bring the template onto the found points (least squares) */
function alignment(points) {
  const mean = (list, k) => list.reduce((n, p) => n + p[k], 0) / list.length;
  const [tx, ty, px, py] = [mean(TEMPLATE, 0), mean(TEMPLATE, 1), mean(points, 0), mean(points, 1)];
  let [a, b, d] = [0, 0, 0];
  TEMPLATE.forEach(([x, y], i) => {
    const [u, v, s, t] = [x - tx, y - ty, points[i][0] - px, points[i][1] - py];
    a += u * s + v * t; b += u * t - v * s; d += u * u + v * v;
  });
  a /= d; b /= d;
  return { a, b, x: px - a * tx + b * ty, y: py - b * tx - a * ty };
}

function cutFace(px, width, height, m) {
  const out = new Float32Array(3 * 112 * 112);
  const n = Math.min(4, Math.max(1, Math.round(Math.hypot(m.a, m.b)))); // average several pixels when shrinking
  for (let y = 0; y < 112; y++) for (let x = 0; x < 112; x++) {
    const sum = [0, 0, 0];
    for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) {
      const [u, v] = [x + (sx + 0.5) / n - 0.5, y + (sy + 0.5) / n - 0.5];
      const [fx, fy] = [m.a * u - m.b * v + m.x, m.b * u + m.a * v + m.y];
      const [x0, y0] = [Math.floor(fx), Math.floor(fy)];
      const [dx, dy] = [fx - x0, fy - y0];
      for (const [qx, qy, weight] of [[x0, y0, (1 - dx) * (1 - dy)], [x0 + 1, y0, dx * (1 - dy)], [x0, y0 + 1, (1 - dx) * dy], [x0 + 1, y0 + 1, dx * dy]]) {
        if (qx < 0 || qy < 0 || qx >= width || qy >= height) continue;
        const at = (qy * width + qx) * 3;
        for (let c = 0; c < 3; c++) sum[c] += px[at + c] * weight;
      }
    }
    for (let c = 0; c < 3; c++) out[c * 112 * 112 + y * 112 + x] = sum[c] / (n * n);
  }
  return out;
}

async function findFaces(image) {
  const { data, info } = await image.clone().raw().toBuffer({ resolveWithObject: true });
  const scale = SIDE / Math.max(info.width, info.height);
  const [w, h] = [Math.max(1, Math.round(info.width * scale)), Math.max(1, Math.round(info.height * scale))];
  const small = await image.clone().resize(w, h, { fit: "fill" }).raw().toBuffer();
  const input = new Float32Array(3 * SIDE * SIDE);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) input[c * SIDE * SIDE + y * SIDE + x] = small[(y * w + x) * 3 + 2 - c]; // blue first
  const faces = [];
  for (const f of readDetections(await run("face-find", "float32", input, [1, 3, SIDE, SIDE]), workerData.faceScore ?? 0.8)) {
    if (Math.min(f.w, f.h) / scale < 36) continue; // passers-by in the background, too small to recognise
    const m = alignment(f.points.map(([x, y]) => [x / scale, y / scale]));
    const vector = pack((await run("face-read", "float32", cutFace(data, info.width, info.height, m), [1, 3, 112, 112])).fc1.data);
    const [x, y] = [Math.max(0, f.x), Math.max(0, f.y)];
    faces.push({ x: x / w, y: y / h, w: Math.min(f.x + f.w, w) / w - x / w, h: Math.min(f.y + f.h, h) / h - y / h, score: f.score, vector });
  }
  return faces;
}

parentPort.on("message", async ({ id, image, tokens, clip, faces }) => {
  try {
    if (tokens) { parentPort.postMessage({ id, result: { vector: await readText(tokens) } }); return; }
    const picture = sharp(image, { failOn: "none" }).flatten({ background: "#fff" }).toColourspace("srgb").removeAlpha();
    parentPort.postMessage({ id, result: { vector: clip ? await describe(picture) : null, faces: faces ? await findFaces(picture) : null } });
  } catch (err) {
    parentPort.postMessage({ id, error: err?.message || String(err) });
  }
});
