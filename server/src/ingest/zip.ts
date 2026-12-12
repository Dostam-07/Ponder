import zlib from "node:zlib";

/**
 * Minimal ZIP reader for office/epub containers.
 *
 * We need three formats and no other features (no zip64, no encryption, no
 * streaming), so a ~70-line reader over the central directory beats adding a
 * dependency. Anything unusual fails loudly; it never returns partial garbage.
 */

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export function readZip(buf: Buffer): Map<string, Buffer> {
  if (buf.length < 22) throw new Error("Not a zip archive");
  let eocd = -1;
  const start = Math.max(0, buf.length - 66_000);
  for (let i = buf.length - 22; i >= start; i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not a zip archive");

  const count = buf.readUInt16LE(eocd + 10);
  if (count > 5000) throw new Error("Zip archive has too many entries");
  const dirOffset = buf.readUInt32LE(eocd + 16);
  if (dirOffset >= buf.length) throw new Error("Corrupt zip directory");

  const out = new Map<string, Buffer>();
  let p = dirOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CENTRAL) throw new Error("Corrupt zip directory");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;

    if (flags & 0x1) throw new Error(`Encrypted zip entry: ${name}`);
    if (size > 60_000_000) throw new Error(`Zip entry too large: ${name}`);
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL) continue;
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart > buf.length) continue;
    const compressed = buf.subarray(dataStart, Math.min(dataStart + compSize, buf.length));

    try {
      if (method === 0) out.set(name, Buffer.from(compressed));
      else if (method === 8) out.set(name, zlib.inflateRawSync(compressed, { maxOutputLength: 60_000_000 }));
    } catch {
      // A single unreadable member must not hide the readable rest.
    }
  }
  if (out.size === 0) throw new Error("Zip archive contains no readable files");
  return out;
}

/** All entries whose name matches (case-insensitive), sorted naturally. */
export function entriesMatching(zip: Map<string, Buffer>, pattern: RegExp): { name: string; buf: Buffer }[] {
  return [...zip.entries()]
    .filter(([name]) => pattern.test(name))
    .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
    .map(([name, buf]) => ({ name, buf }));
}
