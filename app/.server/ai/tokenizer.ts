import { readFile } from "fs/promises";
import { join } from "path";
import { gunzipSync } from "zlib";
import { modelsDir } from "./models";

/** CLIP's text tokenizer: byte-level BPE with the vocabulary OpenAI published. Has to match what the model was trained with. */
interface Vocabulary { ids: Map<string, number>; ranks: Map<string, number>; bytes: string[] }
let loading: Promise<Vocabulary> | null = null;

function byteAlphabet(): string[] {
  const visible = [[33, 126], [161, 172], [174, 255]].flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i));
  const out: string[] = [];
  for (const b of visible) out[b] = String.fromCharCode(b);
  let extra = 0;
  for (let b = 0; b < 256; b++) out[b] ??= String.fromCharCode(256 + extra++);
  // The order of the alphabet gives the first 256 ids: visible characters first, then the rest
  return out;
}

async function load(): Promise<Vocabulary> {
  const bytes = byteAlphabet();
  const merges = gunzipSync(await readFile(join(modelsDir(), "vocabulary.txt.gz"))).toString("utf8").split("\n").slice(1, 49152 - 256 - 2 + 1);
  const letters = [...bytes.keys()].sort((a, b) => {
    const extra = (i: number) => (bytes[i].charCodeAt(0) >= 256 ? 1 : 0);
    return extra(a) - extra(b) || a - b;
  }).map((i) => bytes[i]);
  const words = [...letters, ...letters.map((l) => `${l}</w>`), ...merges.map((m) => m.split(" ").join("")), "<start>", "<end>"];
  return { bytes, ids: new Map(words.map((w, i) => [w, i])), ranks: new Map(merges.map((m, i) => [m, i])) };
}

function split(word: string, ranks: Map<string, number>): string[] {
  let parts = [...word];
  parts[parts.length - 1] += "</w>";
  while (parts.length > 1) {
    let best = -1;
    let rank = Infinity;
    for (let i = 0; i < parts.length - 1; i++) {
      const r = ranks.get(`${parts[i]} ${parts[i + 1]}`);
      if (r !== undefined && r < rank) { rank = r; best = i; }
    }
    if (best < 0) break;
    const pair = [parts[best], parts[best + 1]];
    const next: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] === pair[0] && parts[i + 1] === pair[1]) { next.push(pair[0] + pair[1]); i++; } else next.push(parts[i]);
    }
    parts = next;
  }
  return parts;
}

const LENGTH = 77;
export async function tokenize(text: string): Promise<number[]> {
  const { ids, ranks, bytes } = await (loading ??= load().catch((err) => { loading = null; throw err; }));
  const out = [ids.get("<start>")!];
  for (const [word] of text.toLowerCase().replace(/\s+/g, " ").trim().matchAll(/'s|'t|'re|'ve|'m|'ll|'d|\p{L}+|\p{N}|[^\s\p{L}\p{N}]+/gu)) {
    for (const part of split([...Buffer.from(word, "utf8")].map((b) => bytes[b]).join(""), ranks)) out.push(ids.get(part)!);
  }
  const cut = [...out.slice(0, LENGTH - 1), ids.get("<end>")!];
  return [...cut, ...new Array(LENGTH - cut.length).fill(0)];
}
