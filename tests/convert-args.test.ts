import { describe, expect, test } from "bun:test";

import { __testables } from "@/commands/convert";

const {
  resolveType,
  warningLines,
  audioFormatFromOutputName,
  parseOptionFlags,
  coerceValue,
  resolvePollInterval,
  pickUploadInput,
  resolvePositionals,
  buildTaskOptions,
  unknownOptionKeys,
  parseFileFlags,
  checkFileInputs,
  checkInputs,
} = __testables;

describe("resolveType", () => {
  test("prepends `convert.` when missing", () => {
    expect(resolveType("json_to_excel")).toBe("convert.json_to_excel");
  });
  test("keeps prefix when already present", () => {
    expect(resolveType("convert.json_to_excel")).toBe("convert.json_to_excel");
  });
  test("sends an alias as the converter it names", () => {
    expect(resolveType("ai_text_to_speech")).toBe("convert.ai_text_to_mp3");
    expect(resolveType("convert.ai_markdown_to_speech")).toBe("convert.ai_md_to_mp3");
  });
  test("passes a type the bundle doesn't know through for the API to judge", () => {
    expect(resolveType("brand_new_to_thing")).toBe("convert.brand_new_to_thing");
  });
});

// `out.wav` without --option output_tts used to get MP3 bytes under a .wav name.
describe("audioFormatFromOutputName", () => {
  const tts = "convert.ai_text_to_mp3";

  test("takes the format from a .wav or .mp3 output name", () => {
    expect(audioFormatFromOutputName(tts, {}, "narration.wav")).toEqual({ output_tts: "wav" });
    expect(audioFormatFromOutputName(tts, { voice_tts: "en_paul_neutral" }, "dir/OUT.MP3")).toEqual({
      voice_tts: "en_paul_neutral",
      output_tts: "mp3",
    });
  });

  test("keeps an explicit output_tts that agrees with the name", () => {
    expect(audioFormatFromOutputName(tts, { output_tts: "wav" }, "out.wav")).toEqual({ output_tts: "wav" });
  });

  test("fails before upload when output_tts contradicts the name", () => {
    expect(() => audioFormatFromOutputName(tts, { output_tts: "mp3" }, "out.wav")).toThrow(
      "--option output_tts=mp3 contradicts the output file name out.wav.",
    );
  });

  test("leaves stdout, other extensions and other converters alone", () => {
    expect(audioFormatFromOutputName(tts, {}, "-")).toEqual({});
    expect(audioFormatFromOutputName(tts, {}, "out.audio")).toEqual({});
    expect(audioFormatFromOutputName(tts, { output_tts: "flac" }, "out.flac")).toEqual({ output_tts: "flac" });
    expect(audioFormatFromOutputName("convert.mp4_to_mp3", {}, "out.mp3")).toEqual({});
  });
});

describe("coerceValue", () => {
  test("booleans stay real booleans (the API accepts true/false, not \"true\")", () => {
    expect(coerceValue("true")).toBe(true);
    expect(coerceValue("false")).toBe(false);
  });
  // Numeric-looking values MUST stay strings: several options are string enums
  // of digits, and a JSON number never matches, so the API silently replaced
  // the value with that option's default (--option version=1 ran as version 2).
  test("digits stay strings", () => {
    expect(coerceValue("1")).toBe("1");
    expect(coerceValue("42")).toBe("42");
    expect(coerceValue("-7")).toBe("-7");
    expect(coerceValue("3.14")).toBe("3.14");
  });
  test("strings pass through, including yes/no", () => {
    expect(coerceValue("yes")).toBe("yes");
    expect(coerceValue("no")).toBe("no");
    expect(coerceValue("comma")).toBe("comma");
    expect(coerceValue("")).toBe("");
  });
});

// Regression pin for the silent-wrong-engine bug: assert the OUTGOING PAYLOAD,
// not the exit code - the exit code was SUCCESS the whole time the bug existed.
describe("outgoing payload (buildTaskOptions)", () => {
  test('--option version=1 sends version: "1" (string), not 1', () => {
    const payload = buildTaskOptions({
      fileId: "abc123",
      options: parseOptionFlags(["version=1"]),
    });
    expect(payload["version"]).toBe("1");
    expect(payload["version"]).not.toBe(1);
    expect(payload).toEqual({ file_id: "abc123", version: "1" });
  });

  test("multi-flag invocation keeps both values (the case that already worked)", () => {
    const payload = buildTaskOptions({
      fileId: "abc123",
      options: parseOptionFlags(["version=1", "password=secret123"]),
    });
    expect(payload).toEqual({ file_id: "abc123", version: "1", password: "secret123" });
  });

  test("other digit-valued string enums keep their exact value", () => {
    const payload = buildTaskOptions({
      fileId: "f",
      options: parseOptionFlags(["bitrate=128", "sampling_rate=44100", "audio_channels=2", "bit_depth=24", "image_resolution=300"]),
    });
    expect(payload).toEqual({
      file_id: "f",
      bitrate: "128",
      sampling_rate: "44100",
      audio_channels: "2",
      bit_depth: "24",
      image_resolution: "300",
    });
  });

  test("user options win over anything else in the payload", () => {
    const payload = buildTaskOptions({
      fileId: "abc123",
      options: parseOptionFlags(["file_id=user-wins"]),
    });
    expect(payload["file_id"]).toBe("user-wins");
  });

  test("url input carries through", () => {
    expect(buildTaskOptions({ url: "https://example.com", options: {} })).toEqual({
      url: "https://example.com",
    });
  });
});

describe("unknownOptionKeys", () => {
  test("flags a key the converter does not list", () => {
    expect(unknownOptionKeys("convert.pdf_to_excel", ["versoin"])).toEqual(["versoin"]);
  });
  test("accepts a known key", () => {
    expect(unknownOptionKeys("convert.pdf_to_excel", ["version"])).toEqual([]);
  });
  test("never flags sandbox (a ctio-level flag, not a catalog option)", () => {
    expect(unknownOptionKeys("convert.pdf_to_excel", ["sandbox"])).toEqual([]);
  });
  test("stays silent for an unknown converter (catalog is advisory, not authority)", () => {
    expect(unknownOptionKeys("convert.not_a_real_converter", ["anything"])).toEqual([]);
  });
});

describe("resolvePollInterval", () => {
  test("undefined returns default 500", () => {
    expect(resolvePollInterval(undefined)).toBe(500);
  });
  test("accepts numeric string", () => {
    expect(resolvePollInterval("1000")).toBe(1000);
  });
  test("accepts number", () => {
    expect(resolvePollInterval(2500)).toBe(2500);
  });
  test("accepts the minimum (100ms)", () => {
    expect(resolvePollInterval(100)).toBe(100);
  });
  test("rejects below minimum", () => {
    expect(() => resolvePollInterval(99)).toThrow(/Invalid --poll-interval/);
    expect(() => resolvePollInterval(50)).toThrow();
    expect(() => resolvePollInterval(0)).toThrow();
  });
  test("rejects non-numeric input", () => {
    expect(() => resolvePollInterval("fast")).toThrow(/Invalid --poll-interval/);
  });
});

describe("pickUploadInput", () => {
  test("file source with a path returns path choice (so SDK can extract basename)", () => {
    expect(pickUploadInput({ kind: "file", path: "/tmp/some_real_input.xlsx" })).toEqual({
      kind: "path",
      path: "/tmp/some_real_input.xlsx",
    });
  });

  test("file source with path on Windows-style path", () => {
    expect(pickUploadInput({ kind: "file", path: "C:/repo/ct/sample.json" })).toEqual({
      kind: "path",
      path: "C:/repo/ct/sample.json",
    });
  });

  test("stdin source returns stream choice", () => {
    expect(pickUploadInput({ kind: "stdin" })).toEqual({ kind: "stream" });
  });

  test("defensive: file source without a path falls back to stream choice", () => {
    expect(pickUploadInput({ kind: "file" })).toEqual({ kind: "stream" });
  });

  test("defensive: file source with empty string path falls back to stream choice", () => {
    expect(pickUploadInput({ kind: "file", path: "" })).toEqual({ kind: "stream" });
  });
});

describe("parseOptionFlags", () => {
  test("undefined returns empty object", () => {
    expect(parseOptionFlags(undefined)).toEqual({});
  });
  test("single string entry", () => {
    expect(parseOptionFlags("header=yes")).toEqual({ header: "yes" });
  });
  // Numbers stay strings (only booleans are coerced) - see coerceValue: a JSON
  // number never matches the API's string enums and was silently replaced by
  // the option's default.
  test("array of entries: digits stay strings, booleans become booleans", () => {
    expect(
      parseOptionFlags(["header=yes", "count=12", "enabled=true", "scale=1.5"]),
    ).toEqual({
      header: "yes",
      count: "12",
      enabled: true,
      scale: "1.5",
    });
  });
  test("throws on malformed entry", () => {
    expect(() => parseOptionFlags(["nokey"])).toThrow();
    expect(() => parseOptionFlags(["=value"])).toThrow();
  });
});

describe("resolvePositionals", () => {
  // The bug: `ctio convert -t xml_to_excel out.xlsx --url <URL>` bound out.xlsx
  // to input, leaving no output. With --url set, a lone positional is the output.
  test("--url + single positional -> positional becomes output", () => {
    expect(resolvePositionals("out.xlsx", undefined, true)).toEqual({
      input: undefined,
      output: "out.xlsx",
    });
  });

  test("--url + single positional '-' -> stdout output", () => {
    expect(resolvePositionals("-", undefined, true)).toEqual({
      input: undefined,
      output: "-",
    });
  });

  test("--url + no positionals -> unchanged (runConvert reports missing output)", () => {
    expect(resolvePositionals(undefined, undefined, true)).toEqual({
      input: undefined,
      output: undefined,
    });
  });

  test("--url + two positionals -> unchanged (runConvert rejects input + url together)", () => {
    expect(resolvePositionals("in.xml", "out.xlsx", true)).toEqual({
      input: "in.xml",
      output: "out.xlsx",
    });
  });

  test("no --url + single positional -> unchanged (stays as input)", () => {
    expect(resolvePositionals("data.json", undefined, false)).toEqual({
      input: "data.json",
      output: undefined,
    });
  });

  test("no --url + two positionals -> unchanged (normal file->file)", () => {
    expect(resolvePositionals("data.json", "out.xlsx", false)).toEqual({
      input: "data.json",
      output: "out.xlsx",
    });
  });
});

// The XML/XSD validator takes two files: the XML (the positional input) and the
// XSD schema (--file). ctio had no way to send the second one, so every ctio
// run of it failed on the server with a bare conversion error.
describe("extra input files (--file)", () => {
  test("sends --file uploads as file_id1, file_id2, in order", () => {
    expect(buildTaskOptions({ fileId: "xml", extraFileIds: ["xsd"], options: {} })).toEqual({
      file_id: "xml",
      file_id1: "xsd",
    });
    expect(buildTaskOptions({ fileId: "a", extraFileIds: ["b", "c"], options: {} })).toEqual({
      file_id: "a",
      file_id1: "b",
      file_id2: "c",
    });
  });

  test("parses one or many --file values", () => {
    expect(parseFileFlags(undefined)).toEqual([]);
    expect(parseFileFlags("schema.xsd")).toEqual(["schema.xsd"]);
    expect(parseFileFlags(["a.xsd", "b.xsd"])).toEqual(["a.xsd", "b.xsd"]);
  });

  test("stdin cannot be an extra file", () => {
    expect(() => parseFileFlags("-")).toThrow(/--file/);
  });

  test("the validator runs without a schema: it checks the syntax then", () => {
    expect(() => checkFileInputs("convert.validate_xml_xsd", [])).not.toThrow();
  });

  test("a forgotten file that is not optional fails BEFORE uploading, and is named", () => {
    const inputs = [
      { key: "file_id", description: "XML file" },
      { key: "file_id1", description: "XSD schema" },
    ];
    expect(() => checkInputs("convert.some_type", inputs, [])).toThrow(
      "Missing the XSD schema. convert.some_type takes 2 files: the XML file (input) and the XSD schema (--file).",
    );
    expect(() => checkInputs("convert.some_type", inputs, ["schema.xsd"])).not.toThrow();
  });

  test("an optional file before a required one does not hide the required one", () => {
    const inputs = [
      { key: "file_id", description: "XML file" },
      { key: "file_id1", description: "XSD schema", optional: true },
      { key: "file_id2", description: "style sheet" },
    ];
    expect(() => checkInputs("convert.some_type", inputs, [])).toThrow(/Missing the style sheet/);
  });

  test("the validator with its schema passes", () => {
    expect(() => checkFileInputs("convert.validate_xml_xsd", ["schema.xsd"])).not.toThrow();
  });

  test("too many --file values for the validator is a usage error", () => {
    expect(() => checkFileInputs("convert.validate_xml_xsd", ["a.xsd", "b.xsd"])).toThrow(
      "Too many --file values. convert.validate_xml_xsd takes 2 files: the XML file (input) and the XSD schema (--file, optional).",
    );
  });

  test("single-file converters need no --file", () => {
    expect(() => checkFileInputs("convert.xml_to_csv", [])).not.toThrow();
  });
});

describe("warningLines", () => {
  test("prints each warning the API attached to the new task", () => {
    expect(
      warningLines([
        { code: "OPTIONS_IGNORED", message: "These options are not supported for convert.xml_to_csv and were ignored: delimeter.", options: ["delimeter"] },
        { code: "OPTION_VALUE_REPLACED", message: "These option values are not supported for convert.xml_to_csv and were replaced with the default: delimiter -> comma.", options: ["delimiter"] },
      ]),
    ).toEqual([
      "These options are not supported for convert.xml_to_csv and were ignored: delimeter.",
      "These option values are not supported for convert.xml_to_csv and were replaced with the default: delimiter -> comma.",
    ]);
  });
  test("prints nothing for a clean request", () => {
    expect(warningLines([])).toEqual([]);
  });
});
