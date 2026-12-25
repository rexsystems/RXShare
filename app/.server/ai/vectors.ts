/** Vectors are stored as signed bytes with their own scale, so comparing two takes both lengths into account. */
export const toBytes = (v: Int8Array) => Buffer.from(v.buffer, v.byteOffset, v.length);
export const fromBytes = (b: Buffer | Uint8Array) => new Int8Array(b.buffer, b.byteOffset, b.length);

/** Many vectors back to back in one block of memory: comparing one with 50,000 others takes milliseconds this way */
export class VectorList {
  private data: Float32Array;
  readonly ids: string[] = [];
  constructor(readonly size: number, room = 1024) { this.data = new Float32Array(room * size); }

  get length() { return this.ids.length; }

  add(id: string, v: Int8Array) {
    const at = this.ids.length * this.size;
    if (at + this.size > this.data.length) { const bigger = new Float32Array(this.data.length * 2); bigger.set(this.data); this.data = bigger; }
    let sum = 0;
    for (let i = 0; i < this.size; i++) sum += v[i] * v[i];
    const length = Math.sqrt(sum) || 1;
    for (let i = 0; i < this.size; i++) this.data[at + i] = v[i] / length;
    this.ids.push(id);
  }

  /** Cosine similarity of every vector to the mean of the query vectors. blend: treat that mean as one query of full length. */
  compare(queries: Int8Array[], blend = false): Float32Array {
    const q = new Float32Array(this.size);
    for (const vector of queries) {
      const length = Math.sqrt(vector.reduce((n, v) => n + v * v, 0)) || 1;
      for (let i = 0; i < this.size; i++) q[i] += vector[i] / length / queries.length;
    }
    if (blend) {
      const length = Math.sqrt(q.reduce((n, v) => n + v * v, 0)) || 1;
      for (let i = 0; i < this.size; i++) q[i] /= length;
    }
    const out = new Float32Array(this.length);
    const { data, size } = this;
    for (let row = 0, at = 0; row < out.length; row++, at += size) {
      let dot = 0;
      for (let i = 0; i < size; i++) dot += data[at + i] * q[i];
      out[row] = dot;
    }
    return out;
  }
}
