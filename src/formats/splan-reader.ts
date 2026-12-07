import { inflateSync } from "fflate";

type Point = [number, number];
type Frame = [Point, Point, Point, Point];
export type SplanVersion = 7 | 8;
export type SplanElement =
  | { kind: "path"; points: Point[]; stroke: string; width: number; dash: number; fill?: string; closed?: boolean; bezier?: boolean; arrows?: [number, number] }
  | { kind: "dot"; point: Point; color: string; diameter: number }
  | { kind: "text"; frame: Frame; lines: string[]; font: string; color: string; style: number; alignment: number; size?: number }
  | { kind: "image"; frame: Frame; bmp: Uint8Array<ArrayBuffer> }
  | { kind: "group"; children: SplanElement[] };

export type SplanSheet = { name: string; width: number; height: number; elements: SplanElement[] };
const ansi = new TextDecoder("windows-1252");
const utf16 = new TextDecoder("utf-16le", { fatal: true, ignoreBOM: true });
const maxImageBytes = 32 * 1024 * 1024;
const maxElements = 500_000;
const pathTail = {
  7: { 1: 25, 2: 9, 4: 11, 5: 9, 12: 11 },
  8: { 1: 47, 2: 31, 4: 21, 5: 27, 12: 21 },
} as const;

function color(bytes: Uint8Array, offset: number) {
  return `rgb(${bytes[offset]}, ${bytes[offset + 1]}, ${bytes[offset + 2]})`;
}

class Reader {
  offset = 0;
  remainingElements = maxElements;
  private readonly view: DataView;
  private imageBuffer?: Uint8Array<ArrayBuffer>;
  private imageBytes = 0;

  constructor(private readonly bytes: Uint8Array, readonly version: SplanVersion) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining() { return this.bytes.length - this.offset; }

  fail(message: string): never {
    throw new Error(`sPlan ${this.version}: ${message} at byte ${this.offset}.`);
  }

  take(length: number) {
    if (length < 0 || length > this.remaining) this.fail("unexpected end of file");
    const start = this.offset;
    this.offset += length;
    return this.bytes.subarray(start, this.offset);
  }

  int() {
    const start = this.offset;
    this.take(4);
    return this.view.getInt32(start, true);
  }

  float() {
    const start = this.offset;
    this.take(4);
    const value = this.view.getFloat32(start, true);
    if (!Number.isFinite(value) || Math.abs(value) > 10_000_000) this.fail("invalid coordinate");
    return value;
  }

  point(): Point { return [this.float(), this.float()]; }

  frame(): Frame { return [this.point(), this.point(), this.point(), this.point()]; }

  count(minimumBytes: number, extra = 0, maximum = maxElements) {
    const count = this.int() + extra;
    if (count < 0 || count > maximum || count * minimumBytes > this.remaining) this.fail("invalid record count");
    return count;
  }

  shortString() {
    const length = this.count(1, 0, 255);
    if (this.take(1)[0] !== length) this.fail("invalid short string");
    return ansi.decode(this.take(length));
  }

  string() {
    return this.version === 7 ? this.shortString() : utf16.decode(this.take(this.count(2, 0, 200_000) * 2));
  }

  image() {
    const [cmf, flg] = this.take(2);
    if ((cmf & 15) !== 8 || cmf >> 4 > 7 || (cmf * 256 + flg) % 31 || (flg & 32)) this.fail("invalid embedded bitmap stream");
    const start = this.offset;
    const buffer = this.imageBuffer ??= new Uint8Array(maxImageBytes + 1);
    const decoded = inflateSync(this.bytes.subarray(start), { out: buffer });
    const view = new DataView(decoded.buffer, decoded.byteOffset, decoded.byteLength);
    if (decoded.length < 30 || decoded.length > maxImageBytes || view.getUint32(0, true) !== decoded.length - 4 || view.getUint16(4) !== 0x424d) {
      this.fail("invalid or oversized embedded bitmap");
    }
    const width = view.getInt32(22, true);
    const height = Math.abs(view.getInt32(26, true));
    if (width <= 0 || height <= 0 || width * height > 16_000_000) this.fail("invalid embedded bitmap dimensions");
    this.imageBytes += decoded.length;
    if (this.imageBytes > 96 * 1024 * 1024) this.fail("embedded bitmaps are too large");

    // The zlib record has no length prefix. fflate stops at the last DEFLATE block.
    // Its decoded Adler-32 identifies the checksum immediately before the image trailer.
    let a = 1;
    let b = 0;
    for (const byte of decoded) {
      a = (a + byte) % 65521;
      b = (b + a) % 65521;
    }
    const checksum = b * 65536 + a;
    for (let end = start + 1; end <= this.bytes.length - 8; end++) {
      if (this.view.getUint32(end) !== checksum) continue;
      this.take(end + 8 - this.offset);
      return new Uint8Array(decoded.subarray(4));
    }
    return this.fail("missing embedded bitmap checksum");
  }

  sheetHeader() {
    let name: string;
    if (this.version === 7) {
      const field = this.take(31);
      if (field[0] > 30) this.fail("invalid sheet name");
      name = ansi.decode(field.subarray(1, 1 + field[0]));
    } else {
      name = utf16.decode(this.take(this.count(2, 0, 255) * 2));
    }
    if (/[\u0000-\u001f]/u.test(name)) this.fail("invalid sheet name");
    const height = this.int();
    const width = this.int();
    if (width <= 0 || height <= 0 || width > 10_000 || height > 10_000) this.fail("invalid sheet size");
    this.take(this.version === 7 ? 18 : 16);
    return { name, width: width * 10, height: height * 10, count: this.count(5, 1) };
  }

  skipSplan7Footer() {
    // Two optional positions are stored as float pairs or a single -1 sentinel.
    for (let i = 0; i < 2; i++) {
      if (this.int() !== -1) this.take(4);
    }
    this.take(20);
    // Sheet notes use an ANSI byte count and bytes, without a Pascal length byte.
    this.take(this.count(1, 0, this.remaining));
  }
}

function readText(reader: Reader, options: { multiline?: boolean; evaluated?: "always" | "variable" } = {}): Extract<SplanElement, { kind: "text" }> {
  reader.take(23);
  const frame = reader.frame();
  const alignment = options.multiline ? reader.take(1)[0] : 0;
  let text = options.multiline ? "" : reader.string();
  const font = reader.shortString();
  const attributes = reader.take(options.multiline ? 9 : 14);
  // The font attributes store a Delphi style set, COLORREF and nominal text height.
  const size = reader.version === 7 || options.multiline
    ? new DataView(attributes.buffer, attributes.byteOffset, attributes.byteLength).getUint32(5, true)
    : undefined;
  let lines: string[];
  if (options.multiline) {
    lines = Array.from({ length: reader.count(reader.version === 7 ? 5 : 4, 0, 10_000) }, () => reader.string());
    if (reader.version === 8) reader.take(7);
  } else {
    reader.string(); // Active link is document data. It is never followed.
    reader.take(reader.version === 7 ? 5 : 38);
    if (options.evaluated === "always" || (options.evaluated === "variable" && /<[A-Z][A-Z0-9_]*>/u.test(text))) text = reader.string();
    lines = text.split(/\r\n?|\n/u);
  }
  return { kind: "text", frame, lines, font, color: color(attributes, 1), style: attributes[0], alignment, size };
}

function readSplan7Dimension(reader: Reader, style: Uint8Array): SplanElement {
  const labels = [readText(reader), readText(reader), readText(reader)];
  const mode = reader.take(1)[0];
  const [start, end, , placement] = reader.frame();
  reader.take(10);
  reader.string(); // The formatted label is already stored in the text frame.
  reader.take(10);
  const arrowAngle = reader.int();
  const arrowLength = reader.int();
  const colors = reader.take(8);
  reader.take(5);

  const children: SplanElement[] = [...labels];
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
  // Mode zero is the linear dimension. Other modes keep their stored labels.
  if (mode === 0 && length > 0) {
    const axis: Point = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
    const normal: Point = [-axis[1], axis[0]];
    const offset = (placement[0] - start[0]) * normal[0] + (placement[1] - start[1]) * normal[1];
    const at = (point: Point, along: number, across: number): Point => [
      point[0] + axis[0] * along + normal[0] * across,
      point[1] + axis[1] * along + normal[1] * across,
    ];
    const first = at(start, 0, offset);
    const last = at(end, 0, offset);
    const tipLength = Math.max(0, Math.min(arrowLength, 1000));
    const tipAngle = Math.max(0, Math.min(arrowAngle, 75)) * Math.PI / 180;
    const tipHalfWidth = tipLength * Math.tan(tipAngle);
    const outside = tipHalfWidth > 0 && length < 2 * tipLength;
    const extensionColor = color(colors, 0);
    const dimensionColor = color(colors, 4);
    const width = style[2] || 1;
    const path = (points: Point[], stroke: string, filled = false): SplanElement => ({
      kind: "path", points, stroke, width, dash: 0, closed: filled, fill: filled ? stroke : undefined,
    });
    const overshoot = Math.sign(offset) * tipLength / 3;
    const extension = outside ? tipLength * 1.25 : 0;
    const graphics = [
      path([start, at(first, 0, overshoot)], extensionColor),
      path([end, at(last, 0, overshoot)], extensionColor),
      path([at(first, -extension, 0), at(last, extension, 0)], dimensionColor),
    ];
    if (tipHalfWidth > 0) {
      const direction = outside ? -1 : 1;
      const arrow = (tip: Point, side: number) => path([
        tip, at(tip, side * tipLength, tipHalfWidth), at(tip, side * tipLength, -tipHalfWidth),
      ], dimensionColor, true);
      graphics.push(arrow(first, direction), arrow(last, -direction));
    }
    children.unshift(...graphics);
  }
  return { kind: "group", children };
}

function readElement(reader: Reader, depth = 0): SplanElement {
  if (depth > 64) reader.fail("groups are nested too deeply");
  if (--reader.remainingElements < 0) reader.fail("too many drawing elements");
  const type = reader.take(1)[0];
  if (type === 6 || type === 7) {
    const children = Array.from({ length: reader.count(5, 1) }, () => readElement(reader, depth + 1));
    if (type === 7) {
      const tag = readText(reader, { evaluated: "always" });
      const value = readText(reader, { evaluated: "variable" });
      const flags = reader.take(4);
      if (flags[2]) children.push(tag);
      if (flags[3]) children.push(value);
      reader.string();
      reader.string();
      reader.take(17);
      const propertyCount = reader.version === 7 ? 1 : 4;
      for (let i = 0; i < propertyCount; i++) reader.string();
      reader.take(reader.version === 7 ? 9 : 10);
    }
    return { kind: "group", children };
  }
  if (type === 3 || type === 10) return readText(reader, { multiline: type === 10, evaluated: "variable" });
  if (type === 11) {
    const label = readText(reader);
    reader.string();
    return label;
  }

  const style = reader.take(23);
  const stroke = color(style, 18);
  if (type === 8) return { kind: "dot", point: reader.point(), color: stroke, diameter: style[3] || 12 };
  if (type === 9) return { kind: "image", frame: reader.frame(), bmp: reader.image() };
  if (type === 14 && reader.version === 7) return readSplan7Dimension(reader, style);
  if (type === 1 || type === 2 || type === 4 || type === 5 || type === 12) {
    const count = type === 2 ? 5 : reader.count(8, 1);
    const points = Array.from({ length: count }, () => reader.point());
    const tail = reader.take(pathTail[reader.version][type]);
    const closed = type === 2 || type === 5 || (type === 1 && count > 2
      && Math.hypot(points[0][0] - points[count - 1][0], points[0][1] - points[count - 1][1]) < 0.1);
    return {
      kind: "path", points, stroke, width: style[2] || 1, dash: style[0], closed,
      fill: closed && style[1] !== 1 ? color(style, 14) : undefined,
      bezier: type === 12,
      arrows: type === 4 || type === 12 ? [tail[5], tail[6]] : undefined,
    };
  }
  return reader.fail(`unsupported object type ${type}`);
}

export function readSplan(bytes: Uint8Array): { version: SplanVersion; sheets: SplanSheet[] } {
  const signature = ansi.decode(bytes.subarray(0, 8));
  const version = signature === "\x07SPLAN70" ? 7 : signature === "\x07SPLAN80" ? 8 : undefined;
  if (!version) throw new Error("The file is not an sPlan 7 or sPlan 8 drawing.");
  const reader: Reader = new Reader(bytes, version);
  reader.take(17);
  if (version === 8) {
    reader.string();
    reader.string();
  }
  reader.take(4);
  const sheetCount = reader.count(61, 1, 2000);
  if (!sheetCount) reader.fail("the drawing has no sheets");

  const sheets: SplanSheet[] = [];
  let header = reader.sheetHeader();
  for (let index = 0; index < sheetCount; index++) {
    const { name, width, height, count } = header;
    const elements = Array.from({ length: count }, () => readElement(reader));
    sheets.push({ name: name || `Sheet ${sheets.length + 1}`, width, height, elements });
    if (version === 7) {
      reader.skipSplan7Footer();
      if (index < sheetCount - 1) header = reader.sheetHeader();
      else if (reader.remaining) reader.fail("unexpected data after the last sheet");
      continue;
    }
    const footer = reader.offset;
    // Saved print/view settings have different lengths across sPlan 8 sheets.
    const footerSizes = [102, 104, 110, 114];
    if (index === sheetCount - 1) {
      if (!footerSizes.includes(reader.remaining)) reader.fail("invalid final sheet footer");
      break;
    }
    let next;
    for (const length of footerSizes) {
      if (footer + length >= bytes.length) continue;
      reader.offset = footer + length;
      try { next = reader.sheetHeader(); }
      catch { /* The other footer size may fit this sheet. */ }
      if (next) break;
    }
    if (!next) {
      reader.offset = footer;
      reader.fail("invalid sheet footer");
    }
    header = next;
  }
  return { version, sheets };
}
