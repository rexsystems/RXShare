import { query } from "~/.server/db";
import { ensureModels, modelsState } from "./models";
import { smartSearchOn } from "./indexer";
import { tokenize } from "./tokenizer";
import { fromBytes, VectorList } from "./vectors";
import { readWords } from "./vision";

const SIZE = 512;
const lists = new Map<string, { list: VectorList; used: number }>();

async function photoVectors(userId: string): Promise<VectorList> {
  let entry = lists.get(userId);
  if (!entry) {
    const rows = await query<any>("SELECT upload_id, vector FROM photo_vectors WHERE user_id = ? AND vector IS NOT NULL", [userId]);
    const list = new VectorList(SIZE, Math.max(1024, rows.length));
    for (const r of rows) list.add(r.upload_id, fromBytes(r.vector));
    entry = { list, used: 0 };
    lists.set(userId, entry);
    // 60 MB for 30,000 photos, so only the accounts that searched last stay in memory
    if (lists.size > 8) lists.delete([...lists].sort((a, b) => a[1].used - b[1].used)[0][0]);
  }
  entry.used = Date.now();
  return entry.list;
}

/** Keeps an account that is already in memory up to date. Deleted photos drop out in the SQL that follows a search. */
export function addVector(userId: string, uploadId: string, vector: Int8Array) {
  lists.get(userId)?.list.add(uploadId, vector);
}

const wordCache = new Map<string, Int8Array>();
async function wordVector(text: string): Promise<Int8Array> {
  const known = wordCache.get(text);
  if (known) return known;
  const vector = await readWords(await tokenize(text));
  if (wordCache.size > 500) wordCache.delete(wordCache.keys().next().value!);
  wordCache.set(text, vector);
  return vector;
}

/** What any photo resembles a little. The distance to these says whether a match means something. */
const PLAIN = ["a photo", "a picture of something", "an image", "a photo of a thing", "a snapshot"];
/** Measured on labelled photos: most subjects that are present score above this with their best photo, most made-up words do not */
const CONVINCING = 0.245;

/**
 * Photos that show what the words describe ("dog in the snow", "birthday cake"). Returns nothing rather than a poor
 * guess, because a model like this always has a closest match, also for a name or a typing error.
 */
export async function photosShowing(userId: string, phrase: string): Promise<string[]> {
  if (!/\p{L}{3}/u.test(phrase) || /[\d_]/.test(phrase)) return [];
  if (!await smartSearchOn()) return [];
  if (modelsState().phase !== "ready") { void ensureModels(); return []; }
  try {
    const list = await photoVectors(userId);
    if (list.length === 0) return [];
    const words = [phrase, `a photo of ${phrase}`, `a photo of a ${phrase}`];
    const [wanted, plain] = [await Promise.all(words.map(wordVector)), await Promise.all(PLAIN.map(wordVector))];
    const score = list.compare(wanted, true);
    const base = list.compare(plain);
    let top = -1;
    let lead = 0;
    for (let i = 0; i < score.length; i++) { top = Math.max(top, score[i]); lead = Math.max(lead, score[i] - base[i]); }
    if (top < CONVINCING) return [];
    const cut = Math.max(0.03, lead * 0.4);
    const found: number[] = [];
    for (let i = 0; i < score.length; i++) if (score[i] - base[i] > cut) found.push(i);
    return [...new Set(found.sort((a, b) => score[b] - score[a]).slice(0, 400).map((i) => list.ids[i]))];
  } catch (err: any) {
    console.warn("[rxshare] Smart search failed:", err?.message);
    return [];
  }
}
