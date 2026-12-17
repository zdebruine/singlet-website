/**
 * The member table of a .s1 sample object (Singlet-Bio/singlet docs/format-s1.md section 3), read in the browser from the object's first
 * bytes: a 64-byte header ("SINGLET2", version, member count, table offset and length, file length, sample id) and one entry per member
 * (name, kind, flags, offset, length, decoded length, crc32, digest, JSON meta). Study manifests list members by name only; their
 * offsets are here.
 */
export interface ObjectMember {
  kind: number;
  off: number;
  len: number;
  out_len: number;
}

export class S1ObjectError extends Error {}

const HEADER = 64;
const ENTRY_FIXED = 1 + 1 + 8 + 8 + 8 + 4 + 16 + 4;
const u64 = (v: DataView, o: number) => v.getUint32(o, true) + v.getUint32(o + 4, true) * 2 ** 32;

/** The table's location from the header, so a caller whose first read was short knows what else to read. */
export function tableSpan(head: Uint8Array): { off: number; len: number; fileLen: number; n: number } {
  if (head.length < HEADER) throw new S1ObjectError("object shorter than its header");
  if (new TextDecoder().decode(head.subarray(0, 8)) !== "SINGLET2") throw new S1ObjectError("not a .s1 object (bad magic)");
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (v.getUint16(8, true) !== 1) throw new S1ObjectError("unsupported .s1 version");
  return { n: v.getUint32(12, true), off: u64(v, 16), len: u64(v, 24), fileLen: u64(v, 32) };
}

/** Members by name from the table bytes. */
export function parseMemberTable(tab: Uint8Array, n: number): Record<string, ObjectMember> {
  const v = new DataView(tab.buffer, tab.byteOffset, tab.byteLength);
  const dec = new TextDecoder();
  const out: Record<string, ObjectMember> = {};
  let p = 0;
  for (let i = 0; i < n; i++) {
    if (p + 2 > tab.length) throw new S1ObjectError("member table truncated");
    const nl = v.getUint16(p, true);
    p += 2;
    const name = dec.decode(tab.subarray(p, p + nl));
    p += nl;
    if (p + ENTRY_FIXED > tab.length) throw new S1ObjectError("member table truncated");
    const kind = v.getUint8(p);
    const off = u64(v, p + 2);
    const len = u64(v, p + 10);
    const out_len = u64(v, p + 18);
    const metaLen = v.getUint32(p + 46, true);
    p += ENTRY_FIXED + metaLen;
    out[name] = { kind, off, len, out_len };
  }
  return out;
}

/** Reads the member table with one ranged read (two when the table runs past the first `prefetch` bytes). */
export async function readMembers(range: (off: number, len: number) => Promise<Uint8Array>, prefetch = 65536): Promise<Record<string, ObjectMember>> {
  const head = await range(0, prefetch);
  const t = tableSpan(head);
  const end = t.off + t.len;
  const tab = end <= head.length ? head.subarray(t.off, end) : await range(t.off, t.len);
  return parseMemberTable(tab, t.n);
}
