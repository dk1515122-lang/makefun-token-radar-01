/**
 * Token Radar entrypoint.
 *
 * Reads the sealed snapshot, builds the radar-2 board, refuses any gate-shaped problem, writes
 * board.json and data.js, copies the dashboard and the screenshots, then writes dossier.json last.
 * The output has no clock, no randomness and no network access, so repeated runs are byte-identical.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /\.(?:png|jpe?g)$/i;
const SCREENSHOT_MIN = 3;
const SCREENSHOT_LONG_MAX = 1440;
const SCREENSHOT_SHORT_MIN = 800;

function argument(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && index + 1 < process.argv.length) return process.argv[index + 1] as string;
  const prefixed = process.argv.find((value) => value.startsWith(`--${name}=`));
  return prefixed === undefined ? fallback : prefixed.slice(name.length + 3);
}

function snapshotPath(input: string): string {
  if (existsSync(input)) {
    const stat = statSync(input);
    if (stat.isFile()) return input;
    return join(input, 'snapshot.json');
  }
  return input.endsWith('.json') ? input : join(input, 'snapshot.json');
}

interface CopySummary {
  files: number;
}

/** Copy a source tree into the output tree; missing sources become empty directories. */
function copyTree(from: string, to: string): CopySummary {
  if (!existsSync(from)) {
    mkdirSync(to, { recursive: true });
    return { files: 0 };
  }
  if (!statSync(from).isDirectory()) throw new Error(`${from} is not a directory`);
  mkdirSync(to, { recursive: true });
  let files = 0;
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const source = join(from, name);
    const destination = join(to, name);
    const stat = statSync(source);
    if (stat.isDirectory()) {
      files += copyTree(source, destination).files;
    } else if (stat.isFile()) {
      copyFileSync(source, destination);
      files += 1;
    }
  }
  return { files };
}

function rootImageCount(directory: string): number {
  if (!existsSync(directory) || !statSync(directory).isDirectory()) return 0;
  return readdirSync(directory).filter((name) => {
    const path = join(directory, name);
    return !name.startsWith('.') && IMAGE_NAME.test(name) && statSync(path).isFile();
  }).length;
}

interface ImageInfo {
  kind: 'PNG' | 'JPEG';
  width: number;
  height: number;
  whole: boolean;
}

/** Read a screenshot's format, pixel size and trailer without decoding the full image. */
function imageInfo(bytes: Buffer): ImageInfo | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return {
      kind: 'PNG',
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
      whole: bytes.subarray(bytes.length - 12).includes(Buffer.from('IEND')),
    };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let width = 0;
    let height = 0;
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1] as number;
      if (marker === 0xc0 || marker === 0xc2) {
        height = bytes.readUInt16BE(offset + 5);
        width = bytes.readUInt16BE(offset + 7);
        break;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      offset += 2 + bytes.readUInt16BE(offset + 2);
    }
    return {
      kind: 'JPEG',
      width,
      height,
      whole: bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9,
    };
  }
  return null;
}

/** The gate's screenshot shape: 3..4 whole PNG/JPEG files, each at most 512 KiB, long side <= 1440, short side >= 800. */
function screenshotIssue(directory: string): string | null {
  if (!existsSync(directory) || !statSync(directory).isDirectory()) return 'no screenshots directory';
  const names = readdirSync(directory)
    .filter((name) => !name.startsWith('.') && IMAGE_NAME.test(name) && statSync(join(directory, name)).isFile())
    .sort();
  if (names.length < SCREENSHOT_MIN) return `${names.length} image file(s): hand in 3 views (board, detail, filtered)`;
  if (names.length > SCREENSHOT_CAPS.max) return `${names.length} image files: the gate allows at most ${SCREENSHOT_CAPS.max}`;
  for (const name of names) {
    const path = join(directory, name);
    const size = statSync(path).size;
    if (size > SCREENSHOT_CAPS.max_bytes) return `${name} is ${size} bytes, over the ${SCREENSHOT_CAPS.max_bytes}-byte cap`;
    const info = imageInfo(readFileSync(path));
    if (info === null) return `${name} is neither a PNG nor a JPEG`;
    if (!info.whole) return `${name} is not a whole ${info.kind} file`;
    if (info.width === 0 || info.height === 0) return `${name} has no readable pixel size`;
    if (Math.max(info.width, info.height) > SCREENSHOT_LONG_MAX || Math.min(info.width, info.height) < SCREENSHOT_SHORT_MIN) {
      return `${name} is ${info.width}x${info.height}, outside the ${SCREENSHOT_LONG_MAX}/${SCREENSHOT_SHORT_MIN} bounds`;
    }
  }
  return null;
}

const input = argument('input', '/input');
const out = argument('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const inputFile = snapshotPath(input);

if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}

let snapshot;
try {
  snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
} catch (error) {
  const detail = error instanceof Error ? error.message : String(error);
  process.stderr.write(`token radar: ${detail}\n`);
  process.exit(2);
}

let built;
try {
  built = buildRadar(snapshot);
} catch (error) {
  const detail = error instanceof Error ? error.message : String(error);
  process.stderr.write(`token radar: could not build the radar: ${detail}\n`);
  process.exit(1);
}
const { board, radar } = built;

const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

const shotIssue = screenshotIssue(join(here, 'screenshots'));
if (shotIssue !== null) {
  process.stderr.write(`token radar: screenshots/: ${shotIssue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

rmSync(join(out, 'dashboard'), { recursive: true, force: true });
rmSync(join(out, 'screenshots'), { recursive: true, force: true });
const dashboard = copyTree(join(here, 'dashboard'), join(out, 'dashboard'));
const screenshots = copyTree(join(here, 'screenshots'), join(out, 'screenshots'));
const imageCount = rootImageCount(join(out, 'screenshots'));
if (imageCount < 3) {
  process.stderr.write(
    `token radar: screenshots/ holds ${imageCount} image${imageCount === 1 ? '' : 's'}: hand in 3 PNG or JPEG views (board, detail, filtered)\n`,
  );
  process.exit(1);
}

try {
  writeFileSync(
    join(out, 'dossier.json'),
    buildDossier(out, {
      text_max_bytes: TEXT_MAX_BYTES,
      screenshots: SCREENSHOT_CAPS,
      dashboard: DASHBOARD_CAPS,
    }),
  );
} catch (error) {
  const detail = error instanceof Error ? error.message : String(error);
  process.stderr.write(`token radar: could not write the dossier: ${detail}\n`);
  process.exit(1);
}

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} board rows (${radar.set_aside_size} set aside, ${radar.live_size} live tokens)\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dashboard.files} files), ${join(out, 'screenshots')} (${imageCount} images), ${join(out, 'dossier.json')}\n`,
);
