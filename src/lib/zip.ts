/**
 * Just enough zip to put several downloads into one file in the browser: read the entries of a zip whose members are
 * stored (as the cell export's are: its members are gzip files already), and write a new zip the same way. No
 * compression either way, so nothing here needs a library.
 */

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** The entries of a zip whose members are stored. Throws on a compressed member or a file that is not a zip. */
export function readStoredZip(bytes: Uint8Array): ZipEntry[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (v.getUint32(i, true) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("That file is not a zip.");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const out: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== CENTRAL) throw new Error("The zip's list of files is damaged.");
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (method !== 0) throw new Error(`${name} is compressed inside the zip, which this reader does not open.`);
    if (v.getUint32(local, true) !== LOCAL) throw new Error("The zip is damaged.");
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    if (!name.endsWith("/")) out.push({ name, data: bytes.subarray(start, start + size) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** The pieces of a zip of the given entries, stored, in order. Names are UTF-8. The entries' own bytes are not copied. */
export function zipParts(entries: ZipEntry[]): Uint8Array[] {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  // 1980-01-01 00:00: a fixed date keeps the same content byte-identical
  const TIME = 0;
  const DATE = 0x21;
  for (const e of entries) {
    const name = encoder.encode(e.name);
    const crc = crc32(e.data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, LOCAL, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 0x0800, true);
    head.setUint16(8, 0, true);
    head.setUint16(10, TIME, true);
    head.setUint16(12, DATE, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, e.data.length, true);
    head.setUint32(22, e.data.length, true);
    head.setUint16(26, name.length, true);
    head.setUint16(28, 0, true);
    parts.push(new Uint8Array(head.buffer), name, e.data);

    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, CENTRAL, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, TIME, true);
    c.setUint16(14, DATE, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, e.data.length, true);
    c.setUint32(24, e.data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    const record = new Uint8Array(46 + name.length);
    record.set(new Uint8Array(c.buffer), 0);
    record.set(name, 46);
    central.push(record);
    offset += 30 + name.length + e.data.length;
  }
  const centralSize = central.reduce((n, r) => n + r.length, 0);
  // This writer has no zip64: offsets and counts are 32 and 16 bits. Past that, the file would be unreadable.
  if (offset + centralSize > 0xfffffffe || entries.length > 0xfffe) throw new Error("These cells make a file larger than 4 GB, which cannot be packed here. Take fewer cells from each group, or use the Python or R lines.");
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, EOCD, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return [...parts, ...central, new Uint8Array(end.buffer)];
}

/** A zip of the given entries, as a file to hand to the browser. */
export const writeStoredZip = (entries: ZipEntry[]): Blob => new Blob(zipParts(entries) as BlobPart[], { type: "application/zip" });

/** A name that is safe as a folder in a zip and on every file system. */
export const safeName = (s: string): string => s.trim().replace(/[^\p{L}\p{N}._+-]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "group";
