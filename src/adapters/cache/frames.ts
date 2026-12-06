/**
 * How the cache keeps a body (an entry's JSON, a job's log): compressed with zstd when that is smaller, and with a
 * checksum of the text, so a body damaged on disk reads as missing instead of as something else.
 *
 * A frame is `C P`, its version (1), its codec (0 as is, 1 zstd), the CRC-32 of the text (little-endian), then the
 * bytes. Snyk's results shrink about 7× (npm) to 25× (Maven), a job's log about 10×.
 */

const VERSION = 1;
const HEADER_BYTES = 8;
const AS_IS = 0;
const ZSTD = 1;
/** Below this a text isn't worth compressing: the frame would come out about as big. */
const COMPRESS_FROM_BYTES = 256;
/** zstd's default: about 0.1 ms for 200 KB, and within a few percent of level 9 on these texts. */
const ZSTD_LEVEL = 3;

export function encodeBody(text: string): Uint8Array {
  const bytes = Buffer.from(text, "utf8");
  const packed = bytes.length >= COMPRESS_FROM_BYTES ? Bun.zstdCompressSync(bytes, { level: ZSTD_LEVEL }) : null;
  const compressed = packed !== null && packed.length < bytes.length;
  const data = compressed ? packed : bytes;
  const frame = new Uint8Array(HEADER_BYTES + data.length);
  frame[0] = 0x43;
  frame[1] = 0x50;
  frame[2] = VERSION;
  frame[3] = compressed ? ZSTD : AS_IS;
  new DataView(frame.buffer).setUint32(4, Bun.hash.crc32(bytes), true);
  frame.set(data, HEADER_BYTES);
  return frame;
}

/**
 * Whether a body is a frame of a later codepulse: a version or codec this one doesn't know. Such an entry is not this
 * version's to read, nor to remove as damaged: the file is shared with other versions.
 */
export function isForeignFrame(frame: Uint8Array | null | undefined): boolean {
  return (
    !!frame &&
    frame.length >= HEADER_BYTES &&
    frame[0] === 0x43 &&
    frame[1] === 0x50 &&
    (frame[2] !== VERSION || (frame[3] !== AS_IS && frame[3] !== ZSTD))
  );
}

/** The text a frame holds, or null when it isn't one, is a later version's (see isForeignFrame) or is damaged. */
export function decodeBody(frame: Uint8Array | null | undefined): string | null {
  if (!frame || frame.length < HEADER_BYTES || frame[0] !== 0x43 || frame[1] !== 0x50 || frame[2] !== VERSION)
    return null;
  const codec = frame[3];
  const data = frame.subarray(HEADER_BYTES);
  let bytes: Uint8Array;
  try {
    if (codec === ZSTD) bytes = Bun.zstdDecompressSync(data);
    else if (codec === AS_IS) bytes = data;
    else return null;
  } catch {
    return null;
  }
  const crc = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(4, true);
  if (Bun.hash.crc32(bytes) !== crc) return null;
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8");
}
