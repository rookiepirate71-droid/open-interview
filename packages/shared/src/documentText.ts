/**
 * Document ingestion for rubric extraction (blueprint section 18, stage 1).
 * Turns an uploaded file into plain text that `parseJobDescription` can split
 * into sections. The formats are limited to what a hiring manager actually
 * posts: PDF, DOCX, Markdown and plain text. Anything else is refused rather
 * than guessed at, because a rubric built from mangled text is worse than one
 * that was never built.
 *
 * Inflating a PDF or DOCX container is the only platform-dependent step, so it
 * is injected: the main process passes Node's zlib, the browser test view
 * passes one built on `DecompressionStream`. Everything else parses identically
 * on both sides.
 */

/** The longest text any single document may produce, in characters. */
export const maxExtractedCharacters = 200_000;

/**
 * A document larger than this is refused before it is parsed or inflated. The
 * picker reads the whole file into memory first, so this is the ceiling that
 * keeps a 2 GB "PDF" from becoming a 2 GB string.
 */
export const maxDocumentBytes = 20 * 1024 * 1024;

/** One compressed stream may not expand past this many bytes. */
export const maxInflatedBytes = 32 * 1024 * 1024;

const compressedDocumentTooLarge =
  "That compressed document is larger than this app will open. Paste the text instead.";

/** Decompresses raw-deflate and zlib-wrapped data. Injected by the caller. */
type DocumentInflator = {
  inflate(data: Uint8Array, maxOutputBytes?: number): Promise<Uint8Array>;
  inflateRaw(data: Uint8Array, maxOutputBytes?: number): Promise<Uint8Array>;
};

type DocumentInput = {
  filename: string;
  bytes: Uint8Array;
};

type DocumentExtraction = {
  text: string;
  format: "pdf" | "docx" | "markdown" | "text";
};

export class DocumentExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DocumentExtractionError";
  }
}

/** The inflator the browser test view uses, built on the platform's streams. */
export const browserInflator: DocumentInflator = {
  async inflate(data, maxOutputBytes) {
    return decompressWithStream("deflate", data, maxOutputBytes);
  },
  async inflateRaw(data, maxOutputBytes) {
    return decompressWithStream("deflate-raw", data, maxOutputBytes);
  },
};

async function decompressWithStream(
  format: "deflate" | "deflate-raw",
  data: Uint8Array,
  maxOutputBytes?: number,
): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new DocumentExtractionError(
      "This compressed document cannot be read here. Paste the text instead.",
    );
  }
  // The stream API is chunked and asynchronous, so the whole buffer goes in one
  // write and is read back once the stream has ended.
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream(format));
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      total += value.length;
      if (maxOutputBytes !== undefined && total > maxOutputBytes) {
        await reader.cancel();
        throw new DocumentExtractionError(compressedDocumentTooLarge);
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot < 0 ? "" : filename.slice(dot + 1).toLowerCase();
}

// A PDF is a byte-oriented container, so the text views over it must map one
// byte to one code point exactly. TextDecoder("latin1") cannot be trusted for
// this: on Node the label resolves to windows-1252, which maps 0x80-0x9F to
// different code points and silently corrupts compressed streams. A direct
// mapping is explicit and behaves identically in the main process and the
// browser, which is what makes the parsing shareable.

function latin1(bytes: Uint8Array): string {
  let out = "";
  for (let index = 0; index < bytes.length; index += 1) {
    out += String.fromCharCode(bytes[index]);
  }
  return out;
}

function fromLatin1(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) {
    out[index] = text.charCodeAt(index) & 0xff;
  }
  return out;
}

function utf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes);
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

/**
 * Inflates a PDF stream when it is compressed. Most real PDFs use FlateDecode.
 * A stream with no filter, or with a filter this reader does not handle
 * (DCTDecode images, for instance), is returned as-is so the caller can still
 * find text operators in it, and a failed inflation is not fatal either.
 */
async function inflateStream(
  stream: Uint8Array,
  dictionary: string,
  inflator: DocumentInflator,
): Promise<Uint8Array> {
  if (!/\/Filter\s*\[?\s*\/FlateDecode/.test(dictionary)) {
    return stream;
  }
  try {
    return await inflator.inflate(stream, maxInflatedBytes);
  } catch (error) {
    // A decode failure is not fatal: the raw bytes are still scanned. A size
    // cap is different, because returning the compressed bytes would let the
    // bomb through the text scanner instead.
    if (error instanceof DocumentExtractionError) {
      throw error;
    }
    return stream;
  }
}

/** Unescapes a PDF literal string body (the text between the parentheses). */
function unescapePdfString(body: string): string {
  let out = "";
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char !== "\\") {
      out += char;
      continue;
    }
    const next = body[index + 1];
    if (next === undefined) {
      break;
    }
    index += 1;
    if (next >= "0" && next <= "7") {
      // Up to three octal digits form one byte.
      let digits = next;
      while (digits.length < 3 && /[0-7]/.test(body[index + 1] ?? "")) {
        digits += body[index + 1];
        index += 1;
      }
      out += String.fromCharCode(parseInt(digits, 8) & 0xff);
      continue;
    }
    const escapeMap: Record<string, string> = {
      n: "\n",
      r: "\r",
      t: "\t",
      b: "\b",
      f: "\f",
      "(": "(",
      ")": ")",
      "\\": "\\",
    };
    out += escapeMap[next] ?? next;
  }
  return out;
}

/** Decodes a PDF hex string body (the text between the angle brackets). */
function decodeHexString(body: string): string {
  const hex = body.replace(/[^0-9a-f]/gi, "");
  let out = "";
  for (let index = 0; index + 1 < hex.length; index += 2) {
    out += String.fromCharCode(parseInt(hex.slice(index, index + 2), 16));
  }
  // A trailing single byte is padded with a zero.
  if (hex.length % 2 === 1) {
    out += String.fromCharCode(parseInt(`${hex[hex.length - 1]}0`, 16));
  }
  return out;
}

/**
 * Pulls the readable text out of one PDF content stream. Every `Tj`, `TJ`,
 * `'` and `"` operator contributes its string; a line break is inserted for
 * the positioning operators that start a new line, so words stay in order.
 */
function textFromContentStream(source: string): string {
  let out = "";
  let index = 0;

  const skipWhitespace = () => {
    while (index < source.length && /\s/.test(source[index] ?? "")) {
      index += 1;
    }
  };

  const appendText = (text: string) => {
    if (text.length === 0) {
      return;
    }
    // Separate one drawn string from the previous one unless what was emitted
    // already ends in whitespace. Looking at the emitted text, rather than
    // tracking which operator just ran, keeps the rule in a single place: a
    // TJ array and two Tj strings in a row are the same case.
    if (out.length > 0 && !/\s$/.test(out)) {
      out += " ";
    }
    out += text;
  };

  while (index < source.length) {
    const char = source[index];
    if (char === "(") {
      // A literal string, respecting balanced parentheses and escapes.
      let depth = 1;
      let body = "";
      index += 1;
      while (index < source.length && depth > 0) {
        const inner = source[index];
        if (inner === "\\") {
          body += inner + (source[index + 1] ?? "");
          index += 2;
          continue;
        }
        if (inner === "(") {
          depth += 1;
        } else if (inner === ")") {
          depth -= 1;
          if (depth === 0) {
            index += 1;
            break;
          }
        }
        body += inner;
        index += 1;
      }
      appendText(unescapePdfString(body));
      continue;
    }
    if (char === "<") {
      const end = source.indexOf(">", index);
      if (end < 0) {
        break;
      }
      appendText(decodeHexString(source.slice(index + 1, end)));
      index = end + 1;
      continue;
    }
    if (char === "[" || char === "]") {
      // Array delimiters carry no text; the kerning numbers inside them are
      // dropped, and appendText handles the separation between the strings.
      index += 1;
      continue;
    }
    if (/[A-Za-z'"*]/.test(char)) {
      skipWhitespace();
      const start = index;
      while (index < source.length && /[A-Za-z'"*]/.test(source[index] ?? "")) {
        index += 1;
      }
      const operator = source.slice(start, index).trim();
      if (["Td", "TD", "T*", "TL", "Tm"].includes(operator)) {
        // Tm and Td both move to a new line, and most generators position every
        // line with one of them, so both break the line.
        out += "\n";
      } else if (operator === "BT" || operator === "ET") {
        // A new text object starts on a fresh line, but the very first one
        // carries no text yet, so it must not emit a leading blank line.
        if (out.length > 0) {
          out += "\n";
        }
      }
      continue;
    }
    index += 1;
  }

  return out;
}

async function extractPdfText(
  bytes: Uint8Array,
  inflator: DocumentInflator,
): Promise<string> {
  const source = latin1(bytes);
  const chunks: string[] = [];
  // A stream keyword is preceded by whitespace and is followed by a line
  // break. Matching on the preceding whitespace is what keeps "endstream" of
  // the previous stream from starting a bogus region: its "stream" is part of
  // a longer word, so there is no whitespace immediately before it.
  const streamPattern = /(?<=\s)stream\r?\n/g;
  let match: RegExpExecArray | null;

  while ((match = streamPattern.exec(source)) !== null) {
    const streamStart = match.index + match[0].length;
    // The dictionary that governs this stream sits just before it.
    const dictionary = source.slice(
      Math.max(0, match.index - 600),
      match.index,
    );
    const end = source.indexOf("endstream", streamStart);
    if (end < 0) {
      break;
    }
    const raw = source.slice(streamStart, end);
    // The line ending before `endstream` belongs to the marker, not the data.
    const trimmed = raw.replace(/(\r?\n)$/, "");
    const content = await inflateStream(
      fromLatin1(trimmed),
      dictionary,
      inflator,
    );
    const text = textFromContentStream(latin1(content));
    if (text.trim()) {
      chunks.push(text);
    }
    streamPattern.lastIndex = end;
  }

  return chunks.join("\n");
}

// ---------------------------------------------------------------------------
// DOCX
// ---------------------------------------------------------------------------

/** Little-endian unsigned integer read from a byte view. */
function readUint16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readUint32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

/**
 * Reads one deflated entry out of a ZIP container. A DOCX stores its text in
 * `word/document.xml`, compressed with raw deflate. Stored (uncompressed)
 * entries are read as-is.
 */
async function readZipEntry(
  buffer: Uint8Array,
  entryName: string,
  inflator: DocumentInflator,
): Promise<string | undefined> {
  const view = new DataView(
    buffer.buffer,
    buffer.byteOffset,
    buffer.byteLength,
  );
  const signature = readUint32(view, 0);
  if (signature !== 0x04034b50) {
    return undefined;
  }

  let offset = 0;
  while (offset + 30 <= buffer.length) {
    if (readUint32(view, offset) !== 0x04034b50) {
      break;
    }
    const flags = readUint16(view, offset + 6);
    const method = readUint16(view, offset + 8);
    const compressedSize = readUint32(view, offset + 18);
    const nameLength = readUint16(view, offset + 26);
    const extraLength = readUint16(view, offset + 28);
    const nameStart = offset + 30;
    const name = utf8(buffer.subarray(nameStart, nameStart + nameLength));
    const dataStart = nameStart + nameLength + extraLength;

    if (name === entryName) {
      // Sizes in the local header are zero when a data descriptor is used, in
      // which case the central directory has to be consulted. Word files the
      // app can handle are written with the sizes present, so this is the
      // honest limit of the reader.
      const stored = compressedSize > 0 ? compressedSize : buffer.length - dataStart;
      if (stored < 0 || dataStart + stored > buffer.length) {
        return undefined;
      }
      const data = buffer.subarray(dataStart, dataStart + stored);
      if (method === 0) {
        return utf8(data);
      }
      if (method === 8 && (flags & 0x08) === 0) {
        return utf8(await inflator.inflateRaw(data, maxInflatedBytes));
      }
      return undefined;
    }

    if (compressedSize === 0) {
      break;
    }
    offset = dataStart + compressedSize;
  }
  return undefined;
}

/** Turns WordprocessingML into plain text, one paragraph per line. */
export function textFromWordprocessing(xml: string): string {
  const paragraphs = xml
    .split(/<\/w:p>/)
    .map((paragraph) =>
      paragraph
        .replace(/<w:tab\b[^>]*\/>/g, "\t")
        .replace(/<w:br\b[^>]*\/>/g, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(
          /&(?:lt|gt|amp|quot|apos|#x?[0-9a-fA-F]+);/g,
          (entity) => decodeXmlEntity(entity),
        ),
    )
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
  return paragraphs.join("\n");
}

/**
 * Decodes one XML entity, then neutralises any angle bracket it produced.
 *
 * A DOCX whose text contains `&lt;/answers&gt;` must not become the literal
 * string `</answers>` in the extracted text: every prompt in this app quotes
 * untrusted text between angle-bracket markers and strips brackets from the
 * body, so a manufactured closing tag is exactly the payload those fences exist
 * to stop. Decoding first and removing the brackets afterwards keeps the
 * readable text while making the tag unrepresentable.
 */
function decodeXmlEntity(entity: string): string {
  const decoded = decodeEntityValue(entity);
  return decoded.replace(/[<>]/g, "");
}

function decodeEntityValue(entity: string): string {
  const named: Record<string, string> = {
    "&lt;": "<",
    "&gt;": ">",
    "&amp;": "&",
    "&quot;": '"',
    "&apos;": "'",
  };
  if (named[entity] !== undefined) {
    return named[entity];
  }
  const hex = /^&#x([0-9a-fA-F]+);$/.exec(entity);
  if (hex) {
    return safeFromCodePoint(parseInt(hex[1], 16));
  }
  const dec = /^&#(\d+);$/.exec(entity);
  if (dec) {
    return safeFromCodePoint(Number(dec[1]));
  }
  return entity;
}

function safeFromCodePoint(codePoint: number): string {
  if (
    !Number.isFinite(codePoint) ||
    codePoint < 0 ||
    codePoint > 0x10ffff ||
    // A lone surrogate half is not a character: it survives fromCodePoint but
    // renders as a replacement glyph and corrupts the extracted text.
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return "";
  }
  try {
    return String.fromCodePoint(codePoint);
  } catch {
    return "";
  }
}

async function extractDocxText(
  bytes: Uint8Array,
  inflator: DocumentInflator,
): Promise<string> {
  const xml = await readZipEntry(bytes, "word/document.xml", inflator);
  if (xml === undefined) {
    throw new DocumentExtractionError(
      "That Word document could not be read. Paste the text instead.",
    );
  }
  return textFromWordprocessing(xml);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/** The Node inflator, used by the main process. */
export const nodeInflator: DocumentInflator = {
  async inflate(data, maxOutputBytes) {
    const { inflateSync } = await import("node:zlib");
    return inflateNode(() => inflateSync(data, { maxOutputLength: maxOutputBytes }), maxOutputBytes);
  },
  async inflateRaw(data, maxOutputBytes) {
    const { inflateRawSync } = await import("node:zlib");
    return inflateNode(
      () => inflateRawSync(data, { maxOutputLength: maxOutputBytes }),
      maxOutputBytes,
    );
  },
};

function inflateNode(
  run: () => Uint8Array,
  maxOutputBytes?: number,
): Uint8Array {
  try {
    return new Uint8Array(run());
  } catch (error) {
    // zlib reports a cap as ERR_BUFFER_TOO_LARGE; a malformed stream is left
    // for the caller's non-fatal path.
    if (
      maxOutputBytes !== undefined &&
      error instanceof Error &&
      "code" in error &&
      (error as { code?: unknown }).code === "ERR_BUFFER_TOO_LARGE"
    ) {
      throw new DocumentExtractionError(compressedDocumentTooLarge);
    }
    throw error;
  }
}

/**
 * Extracts plain text from an uploaded document. The result is capped at
 * `maxExtractedCharacters` so a huge file cannot flood the extraction prompt
 * or the store, matching the bound the paste path already enforces.
 *
 * `inflator` is required: the caller passes the one for the platform it is on.
 */
export async function extractDocumentText(
  input: DocumentInput,
  inflator: DocumentInflator,
): Promise<DocumentExtraction> {
  if (input.bytes.length > maxDocumentBytes) {
    throw new DocumentExtractionError(
      "That file is larger than this app will open. Paste the posting instead.",
    );
  }
  const extension = extensionOf(input.filename);
  let format: DocumentExtraction["format"];
  let text: string;

  if (extension === "pdf") {
    format = "pdf";
    text = await extractPdfText(input.bytes, inflator);
  } else if (extension === "docx") {
    format = "docx";
    text = await extractDocxText(input.bytes, inflator);
  } else if (extension === "md" || extension === "markdown") {
    format = "markdown";
    text = utf8(input.bytes);
  } else if (extension === "txt" || extension === "text" || extension === "") {
    format = "text";
    text = utf8(input.bytes);
  } else {
    throw new DocumentExtractionError(
      `A .${extension} file cannot be read. Use a PDF, Word document, Markdown or text file, or paste the posting instead.`,
    );
  }

  const normalized = text.replace(/\r\n?/g, "\n").replace(/\t/g, "  ");
  if (normalized.trim().length === 0) {
    throw new DocumentExtractionError(
      "That file has no readable text. If it is a scanned PDF or an image, paste the posting instead.",
    );
  }

  return { text: normalized.slice(0, maxExtractedCharacters), format };
}
