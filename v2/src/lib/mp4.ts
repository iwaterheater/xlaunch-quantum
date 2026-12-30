// A minimal MP4 writer for one H.264 video track: the samples WebCodecs' VideoEncoder gives out (AVC format, length-
// prefixed NAL units) and its avcC description, in a plain (not fragmented) file with the index first, so it plays and
// uploads anywhere (X included). No B-frames expected: encode with latencyMode "realtime".

export interface Sample {
  data: Uint8Array;
  key: boolean;
}

const enc = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;
const u8 = (...n: number[]): Bytes => new Uint8Array(n);
const u16 = (n: number) => u8((n >>> 8) & 255, n & 255);
const u24 = (n: number) => u8((n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const u32 = (n: number) => u8((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const zeros = (n: number): Bytes => new Uint8Array(n);

function cat(parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
const box = (type: string, ...parts: Uint8Array[]): Bytes => {
  const body = cat(parts);
  return cat([u32(body.length + 8), enc.encode(type), body]);
};
const full = (type: string, version: number, flags: number, ...parts: Uint8Array[]) => box(type, u8(version), u24(flags), ...parts);
const MATRIX = cat([u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000)]);

/** The file: ftyp, moov (the index), mdat (the samples, one chunk). */
export function muxH264(samples: Sample[], avcC: Uint8Array, width: number, height: number, fps: number): Blob {
  const TS = 90000;
  const dur = Math.round(TS / fps);
  const n = samples.length;
  const ms = Math.round((n * 1000) / fps);

  const ftyp = box("ftyp", enc.encode("isom"), u32(512), enc.encode("isomiso2avc1mp41"));
  const avc1 = box(
    "avc1",
    zeros(6),
    u16(1), // data reference index
    zeros(16),
    u16(width),
    u16(height),
    u32(0x00480000),
    u32(0x00480000),
    u32(0),
    u16(1), // frame count
    zeros(32), // compressor name
    u16(0x0018),
    u16(0xffff),
    box("avcC", avcC),
  );
  const keys = samples.map((s, i) => (s.key ? i + 1 : 0)).filter(Boolean);
  const stbl = (offset: number) =>
    box(
      "stbl",
      full("stsd", 0, 0, u32(1), avc1),
      full("stts", 0, 0, u32(1), u32(n), u32(dur)),
      full("stss", 0, 0, u32(keys.length), ...keys.map(u32)),
      full("stsc", 0, 0, u32(1), u32(1), u32(n), u32(1)),
      full("stsz", 0, 0, u32(0), u32(n), ...samples.map((s) => u32(s.data.length))),
      full("stco", 0, 0, u32(1), u32(offset)),
    );
  const moov = (offset: number) =>
    box(
      "moov",
      full("mvhd", 0, 0, u32(0), u32(0), u32(1000), u32(ms), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(2)),
      box(
        "trak",
        full("tkhd", 0, 3, u32(0), u32(0), u32(1), u32(0), u32(ms), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width << 16), u32(height << 16)),
        box(
          "mdia",
          full("mdhd", 0, 0, u32(0), u32(0), u32(TS), u32(n * dur), u16(0x55c4), u16(0)),
          full("hdlr", 0, 0, u32(0), enc.encode("vide"), zeros(12), enc.encode("VideoHandler\0")),
          box(
            "minf",
            full("vmhd", 0, 1, zeros(8)),
            box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))),
            stbl(offset),
          ),
        ),
      ),
    );
  // the index's size doesn't depend on the offset it holds: work it out once, then write it with the real one
  const head = ftyp.length + moov(0).length + 8;
  const data = cat(samples.map((s) => s.data));
  return new Blob([ftyp, moov(head), u32(data.length + 8), enc.encode("mdat"), data], { type: "video/mp4" });
}
