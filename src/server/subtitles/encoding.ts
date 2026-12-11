// Text encodings: detection and decoding without relying on the runtime's
// legacy TextDecoder labels.

export const ENCODINGS = [
  "utf-8",
  "utf-16le",
  "utf-16be",
  "windows-1252",
  "iso-8859-1",
  "iso-8859-15",
  "iso-8859-2",
  "windows-1251",
  "iso-8859-5",
  "windows-1256",
] as const;

export type Encoding = (typeof ENCODINGS)[number];

export function isEncoding(value: string): value is Encoding {
  return (ENCODINGS as readonly string[]).includes(value);
}

/** The likely encoding of a byte string. */
export function detectEncoding(bytes: Uint8Array): Encoding {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  // UTF-16 without a mark: zero bytes in every other place.
  const sample = bytes.subarray(0, 4096);
  let evenZeros = 0;
  let oddZeros = 0;
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0) {
      if (i % 2 === 0) evenZeros++;
      else oddZeros++;
    }
  }
  const pairs = sample.length / 2;
  if (pairs >= 2 && oddZeros > pairs * 0.3 && evenZeros < pairs * 0.05) return "utf-16le";
  if (pairs >= 2 && evenZeros > pairs * 0.3 && oddZeros < pairs * 0.05) return "utf-16be";
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return "utf-8";
  } catch {
    // Not UTF-8: a single-byte code page.
  }
  return guessCodePage(bytes);
}

function guessCodePage(bytes: Uint8Array): Encoding {
  let high = 0;
  let c1 = 0;
  let highLetters = 0;
  let arabicCore = 0;
  let cyrillicDistinct = 0;
  for (const byte of bytes) {
    if (byte < 0x80) continue;
    high++;
    if (byte < 0xa0) c1++;
    if (byte >= 0xc0) highLetters++;
    if (
      (byte >= 0xc1 && byte <= 0xd6) ||
      (byte >= 0xd8 && byte <= 0xdf) ||
      byte === 0xe1 ||
      (byte >= 0xe3 && byte <= 0xe6) ||
      byte === 0xec ||
      byte === 0xed ||
      byte === 0xa1 ||
      byte === 0xba ||
      byte === 0xbf
    ) {
      arabicCore++;
    } else if (
      byte === 0xc0 ||
      byte === 0xd7 ||
      byte === 0xe0 ||
      byte === 0xe2 ||
      (byte >= 0xe7 && byte <= 0xeb) ||
      (byte >= 0xee && byte <= 0xff)
    ) {
      cyrillicDistinct++;
    }
  }
  // Text where nearly every letter is high is Arabic or Cyrillic, not Western.
  let asciiLetters = 0;
  for (const byte of bytes) if ((byte | 0x20) >= 0x61 && (byte | 0x20) <= 0x7a) asciiLetters++;
  if (high > 10 && highLetters > asciiLetters) {
    return arabicCore > cyrillicDistinct * 2 ? "windows-1256" : "windows-1251";
  }
  if (c1 > 0) return "windows-1252";
  return "iso-8859-1";
}

// Code points for bytes 0x80..0xFF of each single-byte encoding. A string of
// 128 characters; "�" marks a byte the encoding leaves undefined.
const LATIN1 = range(0x80, 0x100);
const WIN1252_C1 =
  "€�‚ƒ„…†‡ˆ‰Š‹Œ�Ž��‘’“”•–—˜™š›œ�žŸ";

const TABLES: Partial<Record<Encoding, string>> = {
  "iso-8859-1": LATIN1,
  "windows-1252": WIN1252_C1 + LATIN1.slice(32),
  "iso-8859-15": replaceAt(LATIN1, {
    0xa4: "€", 0xa6: "Š", 0xa8: "š", 0xb4: "Ž",
    0xb8: "ž", 0xbc: "Œ", 0xbd: "œ", 0xbe: "Ÿ",
  }),
  "windows-1251":
    "ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏ" +
    "ђ‘’“”•–—�™љ›њќћџ" +
    " ЎўЈ¤Ґ¦§Ё©Є«¬­®Ї" +
    "°±Ііґµ¶·ё№є»јЅѕї" +
    range(0x410, 0x450),
  "iso-8859-2": range(0x80, 0xa0) +
    "\u00a0\u0104\u02d8\u0141\u00a4\u013d\u015a\u00a7\u00a8\u0160\u015e\u0164\u0179\u00ad\u017d\u017b\u00b0\u0105\u02db\u0142\u00b4\u013e\u015b\u02c7\u00b8\u0161\u015f\u0165\u017a\u02dd\u017e\u017c\u0154\u00c1\u00c2\u0102\u00c4\u0139\u0106\u00c7\u010c\u00c9\u0118\u00cb\u011a\u00cd\u00ce\u010e\u0110\u0143\u0147\u00d3\u00d4\u0150\u00d6\u00d7\u0158\u016e\u00da\u0170\u00dc\u00dd\u0162\u00df\u0155\u00e1\u00e2\u0103\u00e4\u013a\u0107\u00e7\u010d\u00e9\u0119\u00eb\u011b\u00ed\u00ee\u010f\u0111\u0144\u0148\u00f3\u00f4\u0151\u00f6\u00f7\u0159\u016f\u00fa\u0171\u00fc\u00fd\u0163\u02d9",
  "iso-8859-5": range(0x80, 0xa0) + " " + range(0x401, 0x40d) + "­" + range(0x40e, 0x450) +
    "№" + range(0x451, 0x45d) + "§ўџ",
  "windows-1256":
    "€پ‚ƒ„…†‡ˆ‰ٹ‹Œچژڈگ‘’“”•–—ک™ڑ›œ‌‍ں\u00a0،¢£¤¥¦§¨©ھ«¬\u00ad®¯°±²³´µ¶·¸¹؛»¼½¾؟" +
    "ہءآأؤإئابةتثجحخدذرزسشصض×طظعغـفقكàلâمنهوçèéêëىيîïًٌٍَôُِ÷ّùْûü\u200e\u200fے",
};

function range(from: number, to: number): string {
  let out = "";
  for (let code = from; code < to; code++) out += String.fromCharCode(code);
  return out;
}

function replaceAt(base: string, changes: Record<number, string>): string {
  const chars = [...base];
  for (const [byte, char] of Object.entries(changes)) chars[Number(byte) - 0x80] = char;
  return chars.join("");
}

/** Bytes as text, without a byte order mark. */
export function decode(bytes: Uint8Array, encoding: Encoding): string {
  let text: string;
  if (encoding === "utf-8") {
    text = new TextDecoder("utf-8").decode(bytes);
  } else if (encoding === "utf-16le" || encoding === "utf-16be") {
    text = decodeUtf16(bytes, encoding === "utf-16le");
  } else {
    const table = TABLES[encoding];
    let out = "";
    for (const byte of bytes) out += byte < 0x80 ? String.fromCharCode(byte) : table![byte - 0x80];
    text = out;
  }
  return text.replace(/^﻿/, "");
}

function decodeUtf16(bytes: Uint8Array, littleEndian: boolean): string {
  const units: number[] = [];
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    units.push(littleEndian ? bytes[i]! | (bytes[i + 1]! << 8) : (bytes[i]! << 8) | bytes[i + 1]!);
  }
  let out = "";
  for (let i = 0; i < units.length; i += 8192) out += String.fromCharCode(...units.slice(i, i + 8192));
  return out;
}

/** Bytes in any supported encoding as text, and the encoding used. */
export function readText(
  bytes: Uint8Array,
  override?: Encoding,
): { text: string; encoding: Encoding } {
  const encoding = override ?? detectEncoding(bytes);
  return { text: decode(bytes, encoding), encoding };
}
