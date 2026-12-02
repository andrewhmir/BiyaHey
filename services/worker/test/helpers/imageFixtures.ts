/**
 * Tiny image fixtures for the media tests.
 *
 * No binary assets are committed: the three baseline photos are embedded as
 * base64 (a 96x72 JPEG, PNG and WebP, all well under 2 KB each), and every other
 * fixture is assembled from those bytes or built in code (PNG chunks with real
 * deflate payloads, WebP chunks, JPEG APP1/COM segments). The dimensions are
 * 96x72 so the tests can also prove non-square width/height parsing.
 *
 * Test-only module: it may use `node:zlib`; the Worker bundle never imports it.
 */
import { deflateSync } from 'node:zlib';

/** The 96x72 baseline size of the embedded fixtures. */
export const FIXTURE_WIDTH = 96;
export const FIXTURE_HEIGHT = 72;

/** Baseline JPEG (96x72, quality 40). */
const JPEG_BASE64 =
  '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';

/** Baseline PNG (96x72, RGB). */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAGAAAABICAIAAACGBWc0AAAA3ElEQVR4nO3YsQ3CQBAAQZ4aKMIxdVABEaVRhItw5JqcEb3YEEvMhO+LVhdYN27P7TKz7q/p++P+/qv56/SVD4GCQEGgIFAQKAgUxrYs0w9n+x/51bwNCgIFgYJAQaAgUBAoDPeg7/M2KAgUBAoCBYGCQEGg4B4U8zYoCBQECgIFgYJAQaDgHhTzNigIFAQKAgWBgkBBoOAeFPM2KAgUBAoCBYGCQEGg4B4U8zYoCBQECgIFgYJAQaDgHhTzNigIFAQKAgWBgkBBoOAeFPM2KAgUBAoCBYGCQEGgcACAXJ/Yb6wcjQAAAABJRU5ErkJggg==';

/** Baseline lossy WebP (96x72, VP8). */
const WEBP_BASE64 =
  'UklGRsIBAABXRUJQVlA4ILYBAAAQBACdASpgAEgAA4BaJaAABK/dMYyx3TGMsd0xjLHdMYyx3TCtjumLyAD+6t01wv//iHNzdfbcf/61f5Rf7ylSJPO/4veiL/+safndBHnf/+cD//Pf//6xp//lW/jzv//OB//nv//9Y0//yrfx53//nA//z3//+saf/5Vv487//zgf/57///WNP/8q38ed/yR7iX/9ZX+3u42x/ps/7UaTzv/76Lv/3850HG//fou//fznQcb/9+i7/9/OdBxv/36Lv/39HqbY//+cS/+z3//6yv//lQxjzv/76Lv/3850HG//9+i7//3850HG//9+i7//3850HG//9+i7//3850HG//9+i7//39HqbY//+cS/+z3//6yv//lQxjzv/76Lv/3850HG//9+i7//3850HG//9+i7//3850HG//9+i7//3850HG//9+i7//39LjIX/5Je6/3sqb//8K1/EF/K1ZvWQv/7zS/8Br//38B/2hcNr//3zS//4DX//9/gP/9+1FKL//75pf/8Br//+/wH/+/ailF//980v/+A1///f4D//ftRSi//++aX//Aa///v8B//vygAAAA=';

function decodeBase64(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, 'base64'));
}

/** The baseline 96x72 JPEG. */
export function jpegImage(): Uint8Array {
  return decodeBase64(JPEG_BASE64);
}

/** The baseline 96x72 PNG. */
export function pngImage(): Uint8Array {
  return decodeBase64(PNG_BASE64);
}

/** The baseline 96x72 lossy WebP (a simple VP8 container). */
export function webpImage(): Uint8Array {
  return decodeBase64(WEBP_BASE64);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

/** CRC-32 as PNG chunks require it. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function u32be(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

/** Build a PNG chunk: length, type, data, CRC over type+data. */
export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const body = new Uint8Array(4 + typeBytes.length + data.length);
  body.set(u32be(data.length), 0);
  body.set(typeBytes, 4);
  body.set(data, 4 + typeBytes.length);
  const crc = crc32(body.subarray(4));
  const chunk = new Uint8Array(body.length + 4);
  chunk.set(body, 0);
  chunk.set(u32be(crc), body.length);
  return chunk;
}

/** One parsed PNG chunk (raw includes length, type, data and CRC). */
export interface PngChunk {
  type: string;
  data: Uint8Array;
  raw: Uint8Array;
}

/** Parse a PNG into its chunks; throws on a malformed container. */
export function parsePngChunks(bytes: Uint8Array): PngChunk[] {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[index] !== signature[index]) throw new Error('not a PNG');
  }
  const chunks: PngChunk[] = [];
  let offset = signature.length;
  while (offset + 12 <= bytes.length) {
    const length =
      ((bytes[offset] as number) << 24) |
      ((bytes[offset + 1] as number) << 16) |
      ((bytes[offset + 2] as number) << 8) |
      (bytes[offset + 3] as number);
    const end = offset + 12 + (length >>> 0);
    if (end > bytes.length) throw new Error('truncated PNG chunk');
    const type = String.fromCharCode(
      bytes[offset + 4] as number,
      bytes[offset + 5] as number,
      bytes[offset + 6] as number,
      bytes[offset + 7] as number,
    );
    chunks.push({
      type,
      data: bytes.subarray(offset + 8, offset + 8 + (length >>> 0)),
      raw: bytes.subarray(offset, end),
    });
    if (type === 'IEND') break;
    offset = end;
  }
  return chunks;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The IHDR payload for a width/height RGB image. */
function ihdrData(width: number, height: number): Uint8Array {
  return new Uint8Array([
    ...u32be(width),
    ...u32be(height),
    8, // bit depth
    2, // colour type: truecolour RGB
    0, // compression
    0, // filter
    0, // interlace
  ]);
}

/**
 * A real, decodable RGB PNG of any size with deterministic pixel content.
 *
 * `seed` changes the pixels (not the metadata), which matters because the
 * sanitizer strips metadata: two fixtures that differ only in a text chunk
 * sanitize to identical bytes and would be caught as duplicates.
 */
export function buildPng(width = FIXTURE_WIDTH, height = FIXTURE_HEIGHT, seed = 1): Uint8Array {
  const rowLength = 1 + width * 3;
  const raw = new Uint8Array(height * rowLength);
  for (let y = 0; y < height; y += 1) {
    const row = y * rowLength;
    raw[row] = 0; // filter type: none
    for (let x = 0; x < width; x += 1) {
      const base = row + 1 + x * 3;
      raw[base] = (x * 7 + seed * 31) & 0xff;
      raw[base + 1] = (y * 5 + seed * 17) & 0xff;
      raw[base + 2] = (x * 3 + y * 11 + seed) & 0xff;
    }
  }
  const idat = deflateSync(raw);
  return concatBytes([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdrData(width, height)),
    pngChunk('IDAT', new Uint8Array(idat)),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

/** A real PNG carrying a tEXt chunk (as an EXIF-ish metadata carrier). */
export function pngWithTextChunk(text = 'GPSLatitude=14.5995N GPSLongitude=120.9842E'): Uint8Array {
  const textData = new Uint8Array([
    ...new TextEncoder().encode('Comment'),
    0,
    ...new TextEncoder().encode(text),
  ]);
  const chunks = parsePngChunks(buildPng()).map((chunk) => chunk.raw);
  chunks.splice(1, 0, pngChunk('tEXt', textData));
  return concatBytes([PNG_SIGNATURE, ...chunks]);
}

/**
 * A PNG whose IHDR claims the given dimensions without carrying pixel data.
 *
 * Used for the limit tests (too small, over 40 MP): the probe rejects on the
 * header before any decode, so the fixture never has to allocate the pixels.
 */
export function headerOnlyPng(width: number, height: number): Uint8Array {
  return concatBytes([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdrData(width, height)),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

/** A JPEG APP1 (EXIF) segment carrying a GPS-looking payload. */
function jpegApp1Segment(payloadText: string): Uint8Array {
  const exif = new Uint8Array([
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif\0\0"
    ...new TextEncoder().encode(payloadText),
  ]);
  const length = exif.length + 2;
  return new Uint8Array([
    0xff,
    0xe1,
    (length >> 8) & 0xff,
    length & 0xff,
    ...exif,
  ]);
}

/** A JPEG COM segment carrying an arbitrary comment. */
function jpegComSegment(text: string): Uint8Array {
  const data = new TextEncoder().encode(text);
  const length = data.length + 2;
  return new Uint8Array([0xff, 0xfe, (length >> 8) & 0xff, length & 0xff, ...data]);
}

/** The baseline JPEG with an EXIF/GPS APP1 segment inserted after SOI. */
export function jpegWithExif(): Uint8Array {
  const jpeg = jpegImage();
  return concatBytes([
    jpeg.subarray(0, 2),
    jpegApp1Segment('GPSLatitude=14.5995N;GPSLongitude=120.9842E;Make=PhoneMaker'),
    jpeg.subarray(2),
  ]);
}

/** The baseline JPEG with a COM segment and trailing bytes after EOI. */
export function jpegWithCommentAndTrailing(): Uint8Array {
  const jpeg = jpegImage();
  return concatBytes([
    jpeg.subarray(0, 2),
    jpegComSegment('hidden comment with GPS 14.5995N 120.9842E'),
    jpeg.subarray(2),
    new TextEncoder().encode('TRAILING-PAYLOAD-AFTER-EOI'),
  ]);
}

/** One parsed WebP chunk (raw includes fourCC, size, data and padding). */
export interface WebpChunk {
  type: string;
  data: Uint8Array;
  raw: Uint8Array;
}

function u32leBytes(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

/** Parse a WebP file into its chunks. */
export function parseWebpChunks(bytes: Uint8Array): WebpChunk[] {
  if (bytes.length < 12) throw new Error('not a WebP');
  const chunks: WebpChunk[] = [];
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = String.fromCharCode(
      bytes[offset] as number,
      bytes[offset + 1] as number,
      bytes[offset + 2] as number,
      bytes[offset + 3] as number,
    );
    const size =
      (bytes[offset + 4] as number) +
      (bytes[offset + 5] as number) * 0x100 +
      (bytes[offset + 6] as number) * 0x10000 +
      (bytes[offset + 7] as number) * 0x1000000;
    const end = offset + 8 + size + (size % 2);
    chunks.push({
      type,
      data: bytes.subarray(offset + 8, offset + 8 + size),
      raw: bytes.subarray(offset, Math.min(end, bytes.length)),
    });
    offset = end;
  }
  return chunks;
}

/** Build a WebP chunk with the size/padding rules. */
export function webpChunk(type: string, data: Uint8Array): Uint8Array {
  const padded = new Uint8Array(8 + data.length + (data.length % 2));
  padded.set(new TextEncoder().encode(type), 0);
  padded.set(u32leBytes(data.length), 4);
  padded.set(data, 8);
  return padded;
}

/** Wrap chunks in a RIFF/WEBP container with the correct size field. */
export function webpFile(chunks: readonly Uint8Array[]): Uint8Array {
  const body = concatBytes(chunks);
  const output = new Uint8Array(12 + body.length);
  output.set(new TextEncoder().encode('RIFF'), 0);
  output.set(u32leBytes(4 + body.length), 4);
  output.set(new TextEncoder().encode('WEBP'), 8);
  output.set(body, 12);
  return output;
}

/**
 * The baseline WebP rebuilt as an extended file with EXIF and XMP chunks and
 * the matching VP8X flags set.
 */
export function webpWithExifChunks(): Uint8Array {
  const baseChunks = parseWebpChunks(webpImage());
  const vp8x = new Uint8Array([
    0x0c, // flags: EXIF (0x08) | XMP (0x04)
    0,
    0,
    0,
    ...u32leBytes(FIXTURE_WIDTH - 1).slice(0, 3),
    ...u32leBytes(FIXTURE_HEIGHT - 1).slice(0, 3),
  ]);
  const exifText = new TextEncoder().encode('Exif\0\0GPSLatitude=14.5995N;GPSLongitude=120.9842E');
  const xmpText = new TextEncoder().encode('<x:xmpmeta>GPS 14.5995N 120.9842E</x:xmpmeta>');
  return webpFile([
    webpChunk('VP8X', vp8x),
    ...baseChunks.map((chunk) => chunk.raw),
    webpChunk('EXIF', exifText),
    webpChunk('XMP ', xmpText),
  ]);
}

/** One file part of a multipart upload. */
export interface MultipartFile {
  bytes: Uint8Array;
  name: string;
  type: string;
}

/**
 * Serialize a `multipart/form-data` upload body.
 *
 * The tests build the body themselves instead of passing a `FormData` to
 * Miniflare: Miniflare's dispatch path forwards Node's FormData as text/plain
 * (different implementation realm), while a raw body with an explicit boundary
 * reaches the Worker exactly as a browser would send it.
 */
export function multipartBody(
  files: readonly MultipartFile[],
  boundary = '----biyahey-test-boundary',
): { body: Uint8Array; contentType: string } {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const file of files) {
    parts.push(
      encoder.encode(
        `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="photos"; filename="${file.name}"\r\n` +
          `Content-Type: ${file.type}\r\n` +
          '\r\n',
      ),
    );
    parts.push(file.bytes);
    parts.push(encoder.encode('\r\n'));
  }
  parts.push(encoder.encode(`--${boundary}--\r\n`));
  return {
    body: concatBytes(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

/** Bytes that are not an image at all. */
export function notAnImage(): Uint8Array {
  return new TextEncoder().encode('this is definitely not an image file');
}
