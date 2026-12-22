/** biome-ignore-all lint/suspicious/noBitwiseOperators: symbology bit math */
/** biome-ignore-all lint/style/noMagicNumbers: ISO/IEC 18004 and 23941 constants */
// Data encoding shared by Micro QR and rMQR: the text is split into numeric,
// alphanumeric and byte (UTF-8) segments so that it takes as few bits as
// possible, then written out, padded and given Reed-Solomon codewords.

export type CompactQRMode = 0 | 1 | 2;

/** Bits of each mode indicator and character count; -1: mode not available. */
export interface ModeHeader {
  count: readonly [number, number, number];
  indicators: readonly [number, number, number];
  indicatorBits: number;
}

const ALPHANUMERIC = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
const DIGIT = /^[0-9]$/;

/** One character: what it costs and which modes can hold it. */
interface Char {
  value: string;
  bytes: number[];
}

export function toChars(text: string): Char[] {
  return Array.from(text, (value) => {
    let code = value.codePointAt(0) as number;
    // A lone surrogate has no UTF-8 form: U+FFFD, as TextEncoder writes it.
    if (code >= 0xd8_00 && code <= 0xdf_ff) {
      code = 0xff_fd;
    }
    let bytes: number[];
    if (code < 0x80) {
      bytes = [code];
    } else if (code < 0x8_00) {
      bytes = [0xc0 | (code >> 6), 0x80 | (code & 63)];
    } else if (code < 0x1_00_00) {
      bytes = [
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 63),
        0x80 | (code & 63),
      ];
    } else {
      bytes = [
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 63),
        0x80 | ((code >> 6) & 63),
        0x80 | (code & 63),
      ];
    }
    return { value, bytes };
  });
}

const holds = (mode: CompactQRMode, value: string): boolean => {
  if (mode === 0) {
    return DIGIT.test(value);
  }
  if (mode === 1) {
    return ALPHANUMERIC.indexOf(value) !== -1;
  }
  return true;
};

/** Data bits of `length` numeric or alphanumeric characters, or bytes. */
const dataBits = (mode: CompactQRMode, length: number): number => {
  if (mode === 0) {
    return Math.floor(length / 3) * 10 + [0, 4, 7][length % 3];
  }
  if (mode === 1) {
    return Math.floor(length / 2) * 11 + (length % 2) * 6;
  }
  return length * 8;
};

export interface Segment {
  mode: CompactQRMode;
  start: number;
  end: number;
  /** What the character count field holds */
  length: number;
}

/** The segments that take the fewest bits, or null if a character has no mode. */
export function segment(
  chars: readonly Char[],
  header: ModeHeader
): { bits: number; segments: Segment[] } | null {
  const best: number[] = [0];
  const last: Segment[] = [];
  for (let end = 1; end <= chars.length; end++) {
    best[end] = Number.POSITIVE_INFINITY;
    for (const mode of [0, 1, 2] as const) {
      const countBits = header.count[mode];
      if (countBits < 0) {
        continue;
      }
      let length = 0;
      for (let start = end - 1; start >= 0; start--) {
        const char = chars[start];
        if (!holds(mode, char.value)) {
          break;
        }
        length += mode === 2 ? char.bytes.length : 1;
        if (length >= 2 ** countBits) {
          break;
        }
        const bits =
          best[start] +
          header.indicatorBits +
          countBits +
          dataBits(mode, length);
        if (bits < best[end]) {
          best[end] = bits;
          last[end] = { mode, start, end, length };
        }
      }
    }
    if (best[end] === Number.POSITIVE_INFINITY) {
      return null;
    }
  }
  const segments: Segment[] = [];
  for (let end = chars.length; end > 0; end = last[end].start) {
    segments.unshift(last[end]);
  }
  return { bits: best[chars.length], segments };
}

const push = (bits: number[], value: number, length: number): void => {
  for (let i = length - 1; i >= 0; i--) {
    bits.push((value >>> i) & 1);
  }
};

/**
 * The data bits of a symbol that holds `capacity` of them: the segments, the
 * terminator (cut short when the symbol is full) and the padding. Micro QR's
 * M1 and M3 end in a 4-bit codeword, which pads with zeros.
 */
export function dataBitstream(
  chars: readonly Char[],
  segments: readonly Segment[],
  header: ModeHeader,
  terminatorBits: number,
  capacity: number
): number[] {
  const bits: number[] = [];
  for (const { mode, start, end, length } of segments) {
    push(bits, header.indicators[mode], header.indicatorBits);
    push(bits, length, header.count[mode]);
    const run = chars.slice(start, end);
    if (mode === 2) {
      for (const char of run) {
        for (const byte of char.bytes) {
          push(bits, byte, 8);
        }
      }
      continue;
    }
    const text = run.map((char) => char.value).join("");
    const group = mode === 0 ? 3 : 2;
    for (let i = 0; i < text.length; i += group) {
      const part = text.slice(i, i + group);
      if (mode === 0) {
        push(bits, Number(part), [4, 7, 10][part.length - 1]);
      } else if (part.length === 2) {
        push(
          bits,
          ALPHANUMERIC.indexOf(part[0]) * 45 + ALPHANUMERIC.indexOf(part[1]),
          11
        );
      } else {
        push(bits, ALPHANUMERIC.indexOf(part), 6);
      }
    }
  }
  push(bits, 0, Math.min(terminatorBits, capacity - bits.length));
  while (bits.length % 8 !== 0 && bits.length < capacity) {
    bits.push(0);
  }
  for (let pad = 0xec; capacity - bits.length >= 8; pad ^= 0xec ^ 0x11) {
    push(bits, pad, 8);
  }
  while (bits.length < capacity) {
    bits.push(0);
  }
  return bits;
}

/** Product in GF(256) with QR's polynomial, x^8 + x^4 + x^3 + x^2 + 1. */
const multiply = (a: number, b: number): number => {
  let product = 0;
  for (let i = 7; i >= 0; i--) {
    product = (product << 1) ^ ((product >>> 7) * 0x1_1d);
    product ^= ((b >>> i) & 1) * a;
  }
  return product;
};

/** The `count` Reed-Solomon error correction codewords of a block. */
export function errorCodewords(
  data: readonly number[],
  count: number
): number[] {
  // The generator polynomial's coefficients below its leading 1.
  const generator: number[] = new Array(count).fill(0);
  generator[count - 1] = 1;
  let root = 1;
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) {
      generator[j] = multiply(generator[j], root);
      if (j + 1 < count) {
        generator[j] ^= generator[j + 1];
      }
    }
    root = multiply(root, 2);
  }
  const remainder: number[] = new Array(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ (remainder.shift() as number);
    remainder.push(0);
    for (let j = 0; j < count; j++) {
      remainder[j] ^= multiply(generator[j], factor);
    }
  }
  return remainder;
}

/** Bits as codewords, the last one padded with zeros on the right. */
export function toCodewords(bits: readonly number[]): number[] {
  const words: number[] = [];
  for (let i = 0; i < bits.length; i++) {
    words[i >> 3] = (words[i >> 3] ?? 0) | (bits[i] << (7 - (i % 8)));
  }
  return words;
}

/** `data` and the remainder of `data` times x^`degree` divided by `generator`. */
export function bchCode(
  data: number,
  degree: number,
  generator: number
): number {
  let remainder = data;
  for (let i = 0; i < degree; i++) {
    remainder = (remainder << 1) ^ ((remainder >>> (degree - 1)) * generator);
  }
  return (data << degree) | remainder;
}
