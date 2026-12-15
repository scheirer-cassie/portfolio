// Removes location (GPS) data from photos, so uploads don't reveal where they were taken.
//
//   node scripts/strip-location.mjs            → cleans everything in src/images
//   node scripts/strip-location.mjs a.jpg b.png → cleans just these files
//   node scripts/strip-location.mjs --check     → only reports; exits 1 if any photo has a location
//
// Only photos that actually contain a location are touched. JPEG and PNG are cleaned without
// re-compressing: the metadata blocks are cut out and the image bytes are left exactly as they were.
// The colour profile is kept, and so is the rotation (re-added on its own), so photos still look
// and sit the same. Other formats with a location are re-saved by sharp, keeping the colour profile.
// Runs before every deploy (.github/workflows/deploy.yml).
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const targets = args.filter((a) => !a.startsWith("--"));
const IMAGE = /\.(jpe?g|png|webp|tiff?|avif|heic|heif)$/i;

const listFiles = (p) =>
  fs.statSync(p).isDirectory()
    ? fs.readdirSync(p).flatMap((f) => listFiles(path.join(p, f)))
    : IMAGE.test(p) ? [p] : [];

// ---- reading EXIF (a small TIFF structure) ----------------------------------------------
function readTiff(buf) {
  if (buf.length < 8) return null;
  const order = buf.toString("latin1", 0, 2);
  if (order !== "II" && order !== "MM") return null;
  const le = order === "II";
  const u16 = (i) => (i + 2 <= buf.length ? (le ? buf.readUInt16LE(i) : buf.readUInt16BE(i)) : 0);
  const u32 = (i) => (i + 4 <= buf.length ? (le ? buf.readUInt32LE(i) : buf.readUInt32BE(i)) : 0);
  const ifd = (off) => {
    const tags = {};
    const n = u16(off);
    for (let k = 0; k < n && off + 2 + k * 12 + 12 <= buf.length; k++) {
      const e = off + 2 + k * 12;
      tags[u16(e)] = { type: u16(e + 2), count: u32(e + 4), at: e + 8 };
    }
    return tags;
  };
  const ifd0 = ifd(u32(4));
  const orientation = ifd0[0x0112] ? u16(ifd0[0x0112].at) : 1;
  let gps = false;
  if (ifd0[0x8825]) {
    const g = ifd(u32(ifd0[0x8825].at));
    // GPSLatitude (2) / GPSLongitude (4): three rationals; any non-zero part means a real position
    const set = (id) => g[id] && [0, 1, 2].some((k) => u32(u32(g[id].at) + k * 8) > 0);
    gps = Boolean(set(2) || set(4));
  }
  return { gps, orientation };
}
const xmpHasGps = (text) => /GPS(Latitude|Longitude|Position)|exif:GPS|Iptc4xmpExt:LocationCreated/i.test(text);

// a minimal EXIF block holding only the rotation, so a photo still displays upright
function orientationOnlyExif(orientation) {
  const b = Buffer.alloc(6 + 8 + 2 + 12 + 4);
  b.write("Exif\0\0", 0, "latin1");
  b.write("MM", 6, "latin1");
  b.writeUInt16BE(42, 8);
  b.writeUInt32BE(8, 10); // first IFD right after the header
  b.writeUInt16BE(1, 14); // one entry
  b.writeUInt16BE(0x0112, 16); // Orientation
  b.writeUInt16BE(3, 18); // SHORT
  b.writeUInt32BE(1, 20);
  b.writeUInt16BE(orientation, 24);
  b.writeUInt32BE(0, 28); // no next IFD
  return b;
}

// ---- JPEG: cut out the EXIF / XMP / IPTC blocks -------------------------------------------
function cleanJpeg(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  const segments = [];
  let i = 2, hasGps = false, orientation = 1;
  while (i + 4 <= buf.length && buf[i] === 0xff) {
    const marker = buf[i + 1];
    if (marker === 0xda || marker === 0xd9) break; // image data starts: copy the rest untouched
    const len = buf.readUInt16BE(i + 2);
    const body = buf.subarray(i + 4, i + 2 + len);
    const head = body.toString("latin1", 0, 32);
    let kind = "keep";
    if (marker === 0xe1 && head.startsWith("Exif\0")) {
      kind = "meta";
      const t = readTiff(body.subarray(6));
      if (t) { hasGps ||= t.gps; orientation = t.orientation || 1; }
    } else if (marker === 0xe1 && head.startsWith("http://ns.adobe.com/")) {
      kind = "meta";
      hasGps ||= xmpHasGps(body.toString("latin1"));
    } else if (marker === 0xed) {
      kind = "meta"; // Photoshop/IPTC: can hold a city or address
    }
    segments.push({ kind, bytes: buf.subarray(i, i + 2 + len) });
    i += 2 + len;
  }
  if (!hasGps) return { hasGps: false };
  const parts = [buf.subarray(0, 2)];
  if (orientation !== 1) {
    const exif = orientationOnlyExif(orientation);
    const hdr = Buffer.from([0xff, 0xe1, 0, 0]);
    hdr.writeUInt16BE(exif.length + 2, 2);
    parts.push(hdr, exif);
  }
  for (const s of segments) if (s.kind === "keep") parts.push(s.bytes);
  parts.push(buf.subarray(i));
  return { hasGps: true, out: Buffer.concat(parts) };
}

// ---- PNG: drop the eXIf chunk and XMP text chunks -----------------------------------------
function cleanPng(buf) {
  const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(SIG)) return null;
  const chunks = [];
  let i = 8, hasGps = false;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString("latin1", i + 4, i + 8);
    const data = buf.subarray(i + 8, i + 8 + len);
    let drop = false;
    if (type === "eXIf") {
      const t = readTiff(data);
      if (t?.gps) hasGps = true;
      drop = true;
    } else if ((type === "iTXt" || type === "tEXt" || type === "zTXt") && data.toString("latin1", 0, 17) === "XML:com.adobe.xmp") {
      if (xmpHasGps(data.toString("latin1"))) hasGps = true;
      drop = true;
    }
    chunks.push({ drop, bytes: buf.subarray(i, i + 12 + len) });
    i += 12 + len;
    if (type === "IEND") break;
  }
  if (!hasGps) return { hasGps: false };
  return { hasGps: true, out: Buffer.concat([SIG, ...chunks.filter((c) => !c.drop).map((c) => c.bytes)]) };
}

// ---- other formats: ask sharp, and re-save if there's a location ---------------------------
async function cleanOther(file, buf) {
  const sharp = (await import("sharp")).default;
  const meta = await sharp(buf).metadata();
  const fromExif = meta.exif ? readTiff(meta.exif.subarray(meta.exif.indexOf("Exif\0\0") >= 0 ? meta.exif.indexOf("Exif\0\0") + 6 : 0)) : null;
  const hasGps = Boolean(fromExif?.gps || (meta.xmp && xmpHasGps(meta.xmp.toString("latin1"))));
  if (!hasGps) return { hasGps: false };
  const fmt = meta.format === "heif" ? null : meta.format;
  if (!fmt || !sharp.format[fmt]?.output?.buffer) return { hasGps: true, error: `can't re-save ${meta.format} files; convert it to JPEG` };
  const out = await sharp(buf).rotate().keepIccProfile().toFormat(fmt, { quality: 90 }).toBuffer();
  return { hasGps: true, out };
}

const files = (targets.length ? targets : ["src/images"]).flatMap(listFiles);
let found = 0, cleaned = 0, failed = 0;
for (const file of files) {
  const buf = fs.readFileSync(file);
  let r = cleanJpeg(buf) || cleanPng(buf);
  try { r ||= await cleanOther(file, buf); } catch (e) { r = { hasGps: false }; }
  if (!r.hasGps) continue;
  found++;
  if (checkOnly) { console.log(`has a location: ${file}`); continue; }
  if (r.error) { failed++; console.log(`::warning file=${file}::${r.error}`); continue; }
  fs.writeFileSync(file, r.out);
  cleaned++;
  console.log(`removed location: ${file}`);
}
console.log(checkOnly ? `${found} of ${files.length} images have a location` : `cleaned ${cleaned} of ${files.length} images` + (failed ? `, ${failed} couldn't be cleaned` : ""));
if (checkOnly && found) process.exit(1);
