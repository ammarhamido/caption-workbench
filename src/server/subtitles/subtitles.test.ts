import { describe, expect, it } from "vitest";
import { parseSubtitles } from "./parse";
import { clean, convert, merge, mergePreset, shift } from "./tools";
import { decode, detectEncoding } from "./encoding";

const SRT = `1
00:00:01,000 --> 00:00:03,000
Good morning.

2
00:00:05,000 --> 00:00:07,500
<i>Quietly</i> now.
`;

describe("parsing", () => {
  it.each([
    ["vtt", "WEBVTT\n\nNOTE hi\n\n00:01.000 --> 00:02.500\n<v Ann>Hello</v>\n"],
    ["sbv", "0:00:01.000,0:00:02.500\nHello\n"],
    ["subviewer", "[INFORMATION]\n[TITLE]x\n00:00:01.00,00:00:02.50\nHel[br]lo\n"],
    ["sami", "<SAMI><BODY><SYNC Start=1000><P Class=ENCC>Hello<SYNC Start=2500><P>&nbsp;</BODY></SAMI>"],
    ["ttml", '<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="00:00:01.000" end="00:00:02.500">Hello</p></div></body></tt>'],
    ["mpl2", "[10][25]Hello\n"],
    ["tmplayer", "00:00:01:Hello\n00:00:02:\n"],
    ["lrc", "[ar:Someone]\n[00:01.00]Hello\n[00:02.50]\n"],
    ["txt", "[00:00:01] Hello\n[00:00:02.5] \n"],
  ])("reads %s", (format, text) => {
    const parsed = parseSubtitles(text);
    expect(parsed.format).toBe(format);
    expect(parsed.cues[0]).toMatchObject({ start: 1000, text: expect.stringContaining("Hel") });
  });

  it("refuses text without timestamps", () => {
    expect(() => parseSubtitles("just words")).toThrow(/No timestamps/);
  });

  it("reads MicroDVD at 23.976 fps unless the file says otherwise", () => {
    expect(parseSubtitles("{24}{48}Hi").cues[0]).toMatchObject({ start: 1001, end: 2002 });
    expect(parseSubtitles("{1}{1}25\n{25}{50}Hi").cues[0]).toMatchObject({ start: 1000, end: 2000 });
  });
});

describe("convert", () => {
  it("sorts, drops empty cues and keeps styles", () => {
    const out = convert("a.srt", "2\n00:00:05,000 --> 00:00:06,000\n<b>Late</b>\n\n1\n00:00:01,000 --> 00:00:02,000\n<font color=\"red\">Early</font>\n\n3\n00:00:07,000 --> 00:00:08,000\n \n", { format: "srt", keepTop: false });
    expect(out.text).toBe("1\n00:00:01,000 --> 00:00:02,000\nEarly\n\n2\n00:00:05,000 --> 00:00:06,000\n<b>Late</b>\n");
  });
  it("keeps top lines only when asked", () => {
    const top = "1\n00:00:01,000 --> 00:00:02,000\n{\\an8}Sign\n";
    expect(convert("a.srt", top, { format: "srt", keepTop: true }).text).toContain("{\\an8}Sign");
    expect(convert("a.srt", top, { format: "srt", keepTop: false }).text).not.toContain("an8");
  });
});

describe("shift", () => {
  it("clamps at zero and keeps the text", () => {
    const out = shift("a.srt", SRT, { mode: "all", offsetMs: -2000 });
    expect(out.text).toContain("00:00:00,000 --> 00:00:01,000");
    expect(out.text).toContain("<i>Quietly</i> now.");
  });
  it("refuses overlapping sections", () => {
    expect(() =>
      shift("a.srt", SRT, { mode: "sections", sections: [
        { from: "00:00:00", to: "00:00:04", offsetMs: 1 },
        { from: "00:00:03", to: "00:00:09", offsetMs: 1 },
      ] }),
    ).toThrow(/overlap/);
  });
  it("writes other formats as SRT", () => {
    expect(shift("a.sbv", "0:00:01.000,0:00:02.000\nHi\n", { mode: "all", offsetMs: 500 })).toEqual({
      name: "a.srt",
      text: "1\n00:00:01,500 --> 00:00:02,500\nHi\n",
    });
  });
});

describe("clean", () => {
  it("replaces speaker labels with a dash", () => {
    expect(clean("a.srt", "1\n00:00:01,000 --> 00:00:02,000\nANN: Hi\n", { removeSpeakerLabels: true }).text).toContain("\n- Hi\n");
  });
  it("strips tags but keeps italics when asked", () => {
    const out = clean("a.srt", "1\n00:00:01,000 --> 00:00:02,000\n<b><i>Hi</i></b>\n", { stripTags: true, keepItalic: true });
    expect(out.text).toContain("\n<i>Hi</i>\n");
  });
});

describe("merge", () => {
  it("places merge text on top as its own cue", () => {
    const out = merge({ name: "a.srt", text: SRT }, { name: "b.srt", text: SRT }, { mode: "simple", baseColor: "none", mergeColor: "cyan", mergeOnTop: true });
    expect(out.text).toContain('{\\an8}<font color="#00ffff">Good morning.</font>');
    expect(out.text.match(/-->/g)!.length).toBe(4);
  });
});

describe("encoding", () => {
  it("detects Cyrillic code pages and UTF-16 without a mark", () => {
    const cp1251 = new Uint8Array([...Array(30)].flatMap(() => [0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x20]));
    expect(detectEncoding(cp1251)).toBe("windows-1251");
    expect(decode(cp1251, "windows-1251").startsWith("Привет")).toBe(true);
    const wide = new Uint8Array([0x48, 0, 0x69, 0, 0x0a, 0]);
    expect(detectEncoding(wide)).toBe("utf-16le");
  });

  it("detects and decodes Arabic Windows-1256", () => {
    // "مرحبا بكم في هذا الفيلم العربي" in Windows-1256
    const cp1256 = new Uint8Array([
      0xe3, 0xd1, 0xcd, 0xc8, 0xc7, 0x20, 0xc8, 0xdf, 0xe3, 0x20,
      0xdd, 0xed, 0x20, 0xe5, 0xd0, 0xc7, 0x20, 0xc7, 0xe1, 0xdd,
      0xed, 0xe1, 0xe3, 0x20, 0xc7, 0xe1, 0xda, 0xd1, 0xc8, 0xed,
    ]);
    expect(detectEncoding(cp1256)).toBe("windows-1256");
    expect(decode(cp1256, "windows-1256")).toBe("مرحبا بكم في هذا الفيلم العربي");
  });

  it("detects and decodes Ukrainian Windows-1251", () => {
    // "Привіт, як справи? Їжак та єнот ґанок." in Windows-1251
    const uk1251 = new Uint8Array([
      0xcf, 0xf0, 0xe8, 0xe2, 0xb3, 0xf2, 0x2c, 0x20, 0xff, 0xea, 0x20,
      0xf1, 0xef, 0xf0, 0xe0, 0xe2, 0xe8, 0x3f, 0x20, 0xaf, 0xe6, 0xe0,
      0xea, 0x20, 0xf2, 0xe0, 0x20, 0xba, 0xed, 0xee, 0xf2, 0x20, 0xb4,
      0xe0, 0xed, 0xee, 0xea, 0x2e,
    ]);
    expect(detectEncoding(uk1251)).toBe("windows-1251");
    expect(decode(uk1251, "windows-1251")).toBe("Привіт, як справи? Їжак та єнот ґанок.");
  });
});

describe("mergePreset", () => {
  it("converts both files to SRT, merges nearest cue in yellow at bottom, and sets srt-<base> folder", () => {
    const baseVtt = "WEBVTT\n\n00:01.000 --> 00:03.000\nGood morning.\n";
    const otherSrt = "1\n00:00:01,200 --> 00:00:03,100\nصباح الخير.\n";
    const out = mergePreset(
      { name: "episode1.en.vtt", text: baseVtt },
      { name: "episode1.ar.srt", text: otherSrt },
    );
    expect(out.folderName).toBe("srt-episode1.en");
    expect(out.baseSrt.name).toBe("episode1.en.srt");
    expect(out.mergeSrt.name).toBe("episode1.ar.srt");
    expect(out.merged.name).toBe("episode1.en.merged.srt");
    expect(out.baseSrt.text).toContain("00:00:01,000 --> 00:00:03,000\nGood morning.");
    expect(out.merged.text).toContain('Good morning.\n<font color="#ffff00">صباح الخير.</font>');
    expect(out.merged.text).not.toContain("{\\an8}");
  });
});

describe("whole files", () => {
  it("converts ASS with styles, breaks and top lines", () => {
    const ass = `[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:04.00,0:00:06.00,Default,,0,0,0,,Second line\\Nsplit in two\nDialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,{\\i1}Whispered{\\i0} hello\nDialogue: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,{\\an8}Sign on the wall\nDialogue: 0,0:00:09.00,0:00:10.00,Default,,0,0,0,,{\\c&H00FF00&}\n`;
    expect(convert("e.ass", ass, { format: "srt", keepTop: true }).text).toBe(
      "1\n00:00:01,000 --> 00:00:03,500\n<i>Whispered</i> hello\n\n2\n00:00:04,000 --> 00:00:06,000\nSecond line\nsplit in two\n\n3\n00:00:07,000 --> 00:00:08,000\n{\\an8}Sign on the wall\n",
    );
    expect(convert("e.sub", "{24}{48}A\n{72}{96}{y:i}Slanted|two rows\n", { format: "srt", keepTop: false }).text).toContain("<i>Slanted\ntwo rows</i>");
  });

  it("cleans a messy file", () => {
    const cues = [
      "[DOOR SLAMS]", "JOHN: Hello there.", "♪ la la la ♪", "WHERE ARE YOU GOING?", "Wait for me.", "Wait for me.",
      "Synced by someone at www.example.org", "I'm (quietly) leaving.",
    ];
    const starts = [1, 3, 6, 8, 9, 10, 12, 14];
    const text = cues.map((c, i) => `${i + 1}\n00:00:${String(starts[i]).padStart(2, "0")},000 --> 00:00:${String(starts[i]! + 1).padStart(2, "0")},000\n${c}\n`).join("\n");
    const out = clean("m.srt", text, { removeSdh: true, removeWatermarks: true, fixUppercase: true, mergeDuplicates: true });
    expect(out.text).toBe(
      "1\n00:00:03,000 --> 00:00:04,000\nHello there.\n\n2\n00:00:08,000 --> 00:00:09,000\nWhere are you going?\n\n3\n00:00:09,000 --> 00:00:11,000\nWait for me.\n\n4\n00:00:14,000 --> 00:00:15,000\nI'm leaving.\n",
    );
  });

  it("merges by nearest cue", () => {
    const other = "1\n00:00:01,200 --> 00:00:03,100\nBuenos días.\n\n2\n00:00:30,000 --> 00:00:31,000\nGracias.\n";
    const out = merge({ name: "a.srt", text: SRT }, { name: "b.srt", text: other }, { mode: "nearest", thresholdMs: 500, joinLines: false, baseColor: "none", mergeColor: "yellow", mergeOnTop: false });
    expect(out.text).toContain('00:00:01,000 --> 00:00:03,000\nGood morning.\n<font color="#ffff00">Buenos días.</font>');
    expect(out.text).toContain('00:00:30,000 --> 00:00:31,000\n<font color="#ffff00">Gracias.</font>');
  });
});
