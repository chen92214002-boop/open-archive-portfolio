// Development-only inline content editor backend.
// Every piece of copy rendered by the template can be edited from the browser:
// the change is written back into whichever source file owns it
// (`content.ts`, the JSX of any component, or `index.html`).
// Mounted by vite.config.ts only while `vite` (serve) is running.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const ROOT = process.cwd();
const CONTENT_FILE = path.join(ROOT, 'components', 'archive', 'content.ts');
const ASSET_DIR = path.join(ROOT, 'public', 'assets', 'template');
const BACKUP_DIR = path.join(ROOT, '.edit-backups');
const TMP_DIR = path.join(ROOT, '.edit-tmp');
const UPLOAD_LOG = path.join(ROOT, '.edit-uploads.log');
// One line per failed text save — the only way to know which copy the page sent.
const EDIT_LOG = path.join(ROOT, '.edit-requests.log');
const STYLE_FILE = path.join(ROOT, 'user-overrides.css');
const MAX_BACKUPS = 60;
// Upper bound for when the host refuses deletes: stop adding snapshots here so
// the folder cannot grow forever and saving never slows down.
const MAX_BACKUPS_HARD = 240;
const MAX_UPLOAD_BYTES = 80 * 1024 * 1024;
// Raw uploads skip base64 and stream straight to disk, so the ceiling is only a
// guard rail: a 4K master easily lands around a gigabyte. Anything that big is
// compressed before it is published (see COMPRESS_OVER_BYTES).
const MAX_RAW_BYTES = 2 * 1024 * 1024 * 1024;
// A page video should stay in the tens of megabytes. Above this the file is
// re-encoded to a web-friendly H.264 at most 1080p — a 1GB master lands around
// 40–90MB, which is what actually plays smoothly in a browser.
const COMPRESS_OVER_BYTES = 150 * 1024 * 1024;

const IMAGE_EXT = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif']);
const VIDEO_EXT = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv']);
const MEDIA_EXT = new Set([...IMAGE_EXT, ...VIDEO_EXT]);
// The second slot under a paragraph takes documents rather than pictures.
const DOC_EXT = new Set([
  '.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx',
  '.txt', '.md', '.csv', '.zip', '.rar', '.7z', '.psd', '.ai', '.sketch', '.fig',
]);

// TODO(user-facing): nothing here runs in `vite build`.

function fail(res, code, message, extra) {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(Object.assign({ ok: false, message }, extra)));
}

function ok(res, data) {
  res.statusCode = 200;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(Object.assign({ ok: true }, data)));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 140 * 1024 * 1024) {
        reject(new Error('payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

const parseJson = async (req) => {
  const raw = await readBody(req);
  try {
    return JSON.parse(raw || '{}');
  } catch {
    throw new Error('invalid JSON body');
  }
};

// Binary body: collected as buffers, never as a JS string. A 400MB upload as
// one string is slow to build and easy to blow up on; buffers just grow.
function readBodyBuffer(req, limit = MAX_RAW_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        reject(Object.assign(new Error('payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Large binary body: streamed straight to a temp file instead of being held in
// memory. A 1GB clip as a Buffer is a 1GB RSS spike in the dev server; on disk
// it costs nothing and ffmpeg can read it from there in place.
function readBodyToFile(req, dest, limit = MAX_RAW_BYTES) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(dest);
    let total = 0;
    let settled = false;
    const abort = (error) => {
      if (settled) return;
      settled = true;
      out.destroy();
      reject(error);
    };
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        abort(Object.assign(new Error('payload too large'), { statusCode: 413 }));
        req.destroy();
      }
    });
    req.on('error', abort);
    out.on('error', abort);
    out.on('finish', () => {
      if (settled) return;
      settled = true;
      resolve(total);
    });
    req.pipe(out);
  });
}

// ------------------------------------------------------------------ string utils

const squash = (value) => String(value).replace(/\s+/g, ' ').trim();

// Clearing a line is allowed. We still write something invisible so the copy
// keeps its place on the page (and stays clickable for the next edit).
const BLANK = '\u00a0';

const toTsLiteral = (value) =>
  value
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r\n/g, '\\n')
    .replace(/\n/g, '\\n')
    .replace(/\u00a0/g, '\\u00A0');

function unescapeLiteral(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    i += 1;
    if (next === 'n') out += '\n';
    else if (next === 't') out += '\t';
    else if (next === 'r') out += '\r';
    else if (next === 'u') {
      const hex = raw.slice(i + 1, i + 5);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16));
        i += 4;
      } else out += next;
    } else out += next;
  }
  return out;
}

// Attributes whose value must stay intact for the markup to work.
const STRUCTURAL_ATTR =
  /(?:className|class|id|key|type|src|href|to|rel|target|role|aria-[a-z]+|data-[a-z-]+|name|as|htmlFor|for)\s*=\s*(?:"|'|{")?$/;

// A run of text that is really source code rather than copy — never write it.
const CODE_LIKE =
  /[;=]|=>|\/\/|\/\*|^\s*(?:import|export|const|let|var|return|function|if|else|for|while|switch|case|default|type|interface|async|await|class|new|throw|try|catch|typeof|enum)\b/;

// A quoted run that actually contains JSX markup. `{"视觉"}<br /><em>{"work."}</em>`
// makes the plain quote-pair regex span from one expression container to the
// next, swallowing `<br /><em>` as if it were copy. Writing that back would
// shred the source, so anything markup-shaped is never treated as a slot.
const MARKUP_LIKE = /[<>]|\{"|"\}|<[a-zA-Z/!]/;

// Walk back from a JSX text slot to the `{` of an expression ending right
// before it (`{brand} / TEXT`) — used to bake dynamic prefixes into literals.
function expressionStartBefore(src, pos) {
  let i = pos;
  while (i > 0 && /\s/.test(src[i - 1])) i -= 1;
  if (i <= 0 || src[i - 1] !== '}') return null;
  let depth = 0;
  for (let j = i - 1; j >= 0; j -= 1) {
    const ch = src[j];
    if (ch === '}') depth += 1;
    else if (ch === '{') {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return null;
}

// For a quoted literal inside `content.ts`, reconstruct the member path used
// to import it, e.g. ['templateProfile', 'disciplines'] or
// ['templateResume', 'education', 'title']. Lets us tell apart identical
// copy that lives under different fields of the same file.
function accessorPath(src, pos) {
  const keys = [];
  let end = pos;
  for (;;) {
    // The property key this position belongs to, if any (`disciplines: '…'`).
    const km = src.slice(0, end).match(/([\w$]+)\s*:\s*$/);
    if (km) {
      keys.unshift(km[1]);
      end = km.index;
    }
    // The object literal that encloses the current position.
    let depth = 0;
    let found = -1;
    for (let j = end - 1; j >= 0; j -= 1) {
      const ch = src[j];
      if (ch === '}') depth += 1;
      else if (ch === '{') {
        if (depth === 0) {
          found = j;
          break;
        }
        depth -= 1;
      }
    }
    if (found < 0) return keys.length ? keys : null;
    const vm = src.slice(0, found).match(/(?:export\s+const\s+|const\s+|let\s+|var\s+)([\w$]+)\s*=\s*$/);
    if (vm) {
      keys.unshift(vm[1]);
      return keys;
    }
    end = found; // the object is itself a property value — keep walking out
  }
}

// The id of the object literal a source offset sits in — works/entries start
// with `id: '…'`, which is what lets two identical strings be told apart.
function ownerEntryId(src, pos) {
  const before = src.slice(0, pos);
  // The slot may BE the id (`id: '02'`): its own value is the entry's identity,
  // and no earlier `id:` can describe it.
  if (/\bid\s*:\s*$/.test(before)) {
    const own = /^'([^']*)'|^"([^"]*)"/.exec(src.slice(pos));
    if (own) return own[1] ?? own[2];
  }
  const ids = [...before.matchAll(/\bid\s*:\s*'([^']*)'/g)];
  const last = ids[ids.length - 1];
  if (!last) return null;
  const objectStart = before.lastIndexOf('{');
  return last.index > objectStart ? last[1] : null;
}

// The property a source offset belongs to (`caption`, `title`, `alt`, …).
function fieldKey(src, pos) {
  const keys = accessorPath(src, pos);
  return keys && keys.length ? keys[keys.length - 1] : null;
}

// Which `export const … = [...]` the offset sits inside. Ids restart at 01 in
// every array (`reasons` 01 and `fragmentStories` 01 are different entries), so
// an id alone is not an identity — the array name has to travel with it.
function arrayNameAt(src, pos) {
  for (const found of src.matchAll(/export\s+const\s+([\w$]+)[^=]*=\s*\[/g)) {
    const open = found.index + found[0].length - 1;
    if (pos <= open) continue;
    const block = arrayBlock(src, found[1]);
    if (block && pos < block.close) return found[1];
  }
  return null;
}

// ------------------------------------------------------------------- source scan

async function sourceFiles() {
  const files = [];
  const wanted = [CONTENT_FILE, path.join(ROOT, 'main.tsx'), path.join(ROOT, 'index.html')];
  for (const file of wanted) {
    if (fs.existsSync(file)) files.push(file);
  }
  const dirs = [path.join(ROOT, 'components')];
  while (dirs.length) {
    const dir = dirs.pop();
    if (!fs.existsSync(dir)) continue;
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) dirs.push(full);
      else if (/\.(tsx|jsx|ts)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
        // The editor layer is machinery, not editable copy.
        if (entry.name !== 'EditLayer.tsx') files.push(full);
      }
    }
  }
  return [...new Set(files)];
}

// A "slot" is any editable piece of copy inside a source file.
function slotsOf(src, file) {
  const slots = [];

  // 1) quoted string literals
  const quoted = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g;
  let m = quoted.exec(src);
  while (m) {
    const quote = m[0][0];
    const body = m[0].slice(1, -1);
    // Skip quote pairs that merely bracket markup — they are not copy.
    if (!MARKUP_LIKE.test(body)) {
      slots.push({
        file,
        kind: quote === "'" ? 'literal' : 'attr',
        start: m.index,
        end: m.index + m[0].length,
        value: unescapeLiteral(body),
      });
    }
    m = quoted.exec(src);
  }

  // 2) JSX / HTML text — anywhere a run of plain copy sits between markup,
  //    including after an expression (`{value} / SELECTED WORK`).
  //    Only markup files: in a .ts file the gap between `}` and `<` is type
  //    code (`export const workCategories: Array<…`), and writing that back as
  //    JSX would shred the source.
  if (/\.(tsx|jsx|html?)$/i.test(file)) {
    const jsx = /(?:>|})([^<>{}]+)(?=<)/g;
    let j = jsx.exec(src);
    while (j) {
      const raw = j[1];
      if (raw.trim() && !CODE_LIKE.test(raw)) {
        slots.push({
          file,
          kind: 'jsx-text',
          start: j.index + 1,
          end: j.index + 1 + raw.length,
          value: squash(raw),
        });
      }
      j = jsx.exec(src);
    }
  }

  return slots;
}

// Drop values that are markup plumbing rather than visible copy — attribute
// strings, and anything living inside an `aria-*={…}` expression such as
// `aria-label={isResume ? 'Profile' : undefined}`, whose words are never shown.
function keepAsCopy(slot, src) {
  if (slot.kind === 'jsx-text') return true;
  const before = src.slice(Math.max(0, slot.start - 80), slot.start);
  if (STRUCTURAL_ATTR.test(before.slice(-40))) return false;
  const opened = Math.max(before.lastIndexOf('<'), before.lastIndexOf('>'));
  return !/\baria-[a-z-]+\s*=\s*\{[^<>]*$/.test(before.slice(opened + 1));
}

async function scan() {
  const files = await sourceFiles();
  const slots = [];
  for (const file of files) {
    const src = await fsp.readFile(file, 'utf8');
    for (const slot of slotsOf(src, file)) {
      if (keepAsCopy(slot, src)) slots.push(slot);
    }
  }
  return slots;
}

function render(slot, next) {
  // How the replacement text is written back depends on where it lived; JSX
  // text is handled by patchSource, which keeps plain words plain.
  return next;
}


// One line of JSX copy. Plain words stay plain; only a line that would break
// the parser is wrapped in an expression container.
function jsxLine(text) {
  const needsWrap = /[{}<>]/.test(text) || /^\s|\s$/.test(text);
  return needsWrap ? `{${JSON.stringify(text)}}` : text;
}

function patchSource(src, slot, next) {
  const file = slot.file ?? '';
  const head = src.slice(0, slot.start);
  const tail = src.slice(slot.end);

  // Clearing copy: write a readable blank placeholder instead of an
  // invisible character, and keep the syntax valid for each file type.
  if (next === BLANK) {
    if (slot.kind === 'jsx-text') return `${head}{'\\u00A0'}${tail}`;
    if (/\.html?$/.test(file)) return `${head}"&nbsp;"${tail}`;
    // Quoted slots keep their own quote style, just escaped.
    return slot.kind === 'attr'
      ? `${head}"\\u00A0"${tail}`
      : `${head}'${toTsLiteral(next)}'${tail}`;
  }

  if (slot.kind === 'jsx-text') {
    // Line breaks typed on the page are real lines. HTML collapses a newline
    // character into a space, so writing `\n` inside a quoted string silently
    // merges the paragraph — emit actual <br /> elements instead.
    if (next.includes('\n')) {
      const lines = next.split('\n').map((line) => line.trim()).filter(Boolean);
      return `${head}${lines.map(jsxLine).join('<br />')}${tail}`;
    }
    // Plain words stay plain — wrapping every save in `{"…"}` is what turns a
    // tidy heading into markup hair that later scans cannot read. Fall back to
    // an expression container only when the text itself would break JSX.
    const needsWrap = /[{}<>]/.test(next) || /^\s|\s$/.test(next);
    return needsWrap ? `${head}{${JSON.stringify(next)}}${tail}` : `${head}${next}${tail}`;
  }
  if (slot.kind === 'attr') {
    return `${head}"${next.replace(/"/g, '&quot;')}"${tail}`;
  }
  return `${head}'${toTsLiteral(next)}'${tail}`;
}

// --------------------------------------------------------------------- backups

// Windows briefly locks files (antivirus scanning a just-touched file, another
// editor session, a sync client), which shows up as EPERM/EBUSY on writeFile.
// The lock usually clears within a few seconds, so retry long enough to outlast
// it, then fall back through progressively more forceful strategies:
//   1. plain write, backed off over ~6s
//   2. write a sibling temp file and rename it over the target
//   3. move the locked file aside first, then write a fresh one in its place
//   4. copyFile over the target (different sharing semantics than WriteFile)
// Removing files can be refused by the host (sandboxed delete, antivirus hold,
// read-only folder). Cleanup must never be the reason a save fails, so every
// unlink below is best-effort.
const WRITE_RETRYABLE = ['EPERM', 'EBUSY', 'EACCES', 'ETXTBSY'];

async function removeQuietly(file) {
  try {
    await fsp.rm(file, { force: true });
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function writeFileRetry(file, data, encoding = 'utf8') {
  let lastError;

  // A read-only attribute surfaces as EPERM on Windows. Clearing it is cheap
  // and harmless, so always try before giving up on the direct write.
  try {
    await fsp.chmod(file, 0o666);
  } catch {
    /* not fatal — the retries below still get their chance */
  }

  // Strategy 1: direct write, backed off. Total wait is roughly 7 seconds,
  // which comfortably outlasts a typical antivirus scan window.
  const delays = [150, 300, 500, 800, 1200, 1500, 1500, 1500];
  for (let i = 0; i < delays.length; i += 1) {
    try {
      await fsp.writeFile(file, data, encoding);
      return;
    } catch (error) {
      lastError = error;
      // Out of disk space will not fix itself by waiting.
      if (error?.code === 'ENOSPC') {
        const full = new Error('磁盘空间不足，无法保存。请清理磁盘后重试。');
        full.code = 'ENOSPC';
        full.cause = error;
        throw full;
      }
      if (!WRITE_RETRYABLE.includes(error?.code)) throw error;
      await sleep(delays[i]);
    }
  }

  // Strategy 2: temp file + rename over the target. A rename replaces the
  // directory entry, so a handle that blocks writes can still be swapped out.
  const tmp = `${file}.oa-tmp-${process.pid}`;
  try {
    await fsp.writeFile(tmp, data, encoding);
    await fsp.rename(tmp, file);
    return;
  } catch {
    /* fall through */
  }

  // Strategy 3: move the locked file out of the way, then write a new one at
  // the original path. Some editors hold a deny-write handle but still permit
  // the file to be renamed. Restore the original if the fresh write fails.
  const aside = `${file}.oa-old-${process.pid}`;
  try {
    await fsp.rename(file, aside);
    try {
      await fsp.writeFile(file, data, encoding);
      await removeQuietly(aside);
      await removeQuietly(tmp);
      return;
    } catch (error) {
      await fsp.rename(aside, file).catch(() => {});
      lastError = error;
    }
  } catch {
    /* the file is held too tightly to rename */
  }

  // Strategy 4: copyFile onto the target. Its sharing rules differ from the
  // plain write path and it sometimes succeeds where writeFile is refused.
  try {
    await fsp.writeFile(tmp, data, encoding);
    await fsp.copyFile(tmp, file);
    await removeQuietly(tmp);
    return;
  } catch {
    /* nothing left to try */
  }

  await removeQuietly(tmp);
  await removeQuietly(aside);
  throw lastError ?? new Error('文件被占用，保存失败。');
}

async function backup(file) {
  // Undo history is a convenience: a locked folder must never block the edit.
  try {
    await fsp.mkdir(BACKUP_DIR, { recursive: true });

    // The host may refuse every delete, in which case the folder grows without
    // bound and each save pays for a full listing. Past a hard ceiling we stop
    // adding snapshots so saving stays fast; undo keeps working on what is there.
    const existing = await fsp.readdir(BACKUP_DIR).catch(() => []);
    if (existing.length >= MAX_BACKUPS_HARD) {
      console.warn(
        `[edit] 备份目录已有 ${existing.length} 份快照（宿主拒绝清理），本次跳过备份，保存不受影响。`,
      );
      return;
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const rel = path.relative(ROOT, file).replace(/[\\/]/g, '__');
    const target = path.join(BACKUP_DIR, `${stamp}__${rel}`);
    await fsp.copyFile(file, target);
    // Trim old copies. If the host refuses the delete we simply keep them —
    // the extra files are harmless and `undo` still reads the newest one.
    try {
      const files = (await fsp.readdir(BACKUP_DIR)).sort();
      for (const name of files.slice(0, Math.max(0, files.length - MAX_BACKUPS))) {
        if (!(await removeQuietly(path.join(BACKUP_DIR, name)))) break;
      }
    } catch {
      /* listing failed too — nothing worth failing a save over */
    }
  } catch (error) {
    console.warn('[edit] 备份失败，已跳过（编辑继续）：', error?.code || error?.message);
  }
}

async function revertEdit() {
  const exists = await fsp
    .stat(BACKUP_DIR)
    .then(() => true)
    .catch(() => false);
  if (!exists) return { code: 404, message: '还没有可撤销的记录。' };
  const files = (await fsp.readdir(BACKUP_DIR)).sort();
  if (!files.length) return { code: 404, message: '还没有可撤销的记录。' };
  const latest = files[files.length - 1];
  const match = latest.match(/^[^_]+(?:__)(.+)$/);
  const target = match ? path.join(ROOT, match[1].split('__').join(path.sep)) : CONTENT_FILE;
  await fsp.copyFile(path.join(BACKUP_DIR, latest), target);
  await removeQuietly(path.join(BACKUP_DIR, latest));
  return { code: 200, message: `已撤销 ${path.relative(ROOT, target)} 的上一步修改` };
}

// ----------------------------------------------------------------- text editing

// Map each `content.ts` accessor (`templateProfile.disciplines`) to the CSS
// classes of the JSX element that renders it. Used to tell apart identical
// copy that lives under different fields of the same file.
async function accessorClasses() {
  const map = new Map();
  const ref = /\b(?:templateProfile|templateResume)(?:\.[\w$]+)+/g;
  for (const file of await sourceFiles()) {
    if (file === CONTENT_FILE) continue;
    const src = await fsp.readFile(file, 'utf8');
    let m = ref.exec(src);
    while (m) {
      const before = src.slice(Math.max(0, m.index - 400), m.index);
      const classes = [...before.matchAll(/(?:className|class)\s*=\s*"([^"]*)"/g)];
      const last = classes[classes.length - 1];
      if (last) {
        const tokens = last[1].split(/\s+/).filter(Boolean);
        const set = map.get(m[0]) ?? new Set();
        for (const token of tokens) set.add(token);
        map.set(m[0], set);
      }
      m = ref.exec(src);
    }
  }
  return map;
}

// True when the clicked element's classes point at this accessor.
function hintsMatchAccessor(hints, classes) {
  if (!classes) return false;
  return hints.some((h) => classes.has(h));
}

async function saveText(payload) {
  const from = String(payload.from ?? '');
  const to = String(payload.to ?? '');

  // A cleared line is sent back as a blank marker — it stays editable.
  const fromBlank = squash(from) === '' && from.includes(BLANK);
  if (!from.trim() && !fromBlank) return { code: 400, message: '缺少原文，无法定位。' };

  // Bare counters ("02", "03 / 08") with no identity attached are rendered from
  // data, never stored as copy — the gallery counter is the one that still looks
  // editable. Say what it is instead of the generic "appears in N files" dead end.
  if (!payload.workId && !payload.field && !payload.owner && /^\d{1,2}(\s*[\/·]\s*\d{1,2})?$/.test(from.trim())) {
    return { code: 409, message: '这是页面自动生成的编号，不在这里修改。点旁边的标题或正文即可编辑。' };
  }

  // An empty edit means "leave this line blank" — still a valid save.
  const blank = squash(to) === '';
  const writeTo = blank ? BLANK : to;

  // Audit mode: locate the slot and validate the patch, but never touch disk.
  // Lets the whole site be checked without rewriting hundreds of files.
  const dryRun = payload.dryRun === true;
  const commit = async (file, next) => {
    if (dryRun) return;
    await backup(file);
    await writeFileRetry(file, next, 'utf8');
  };

  // CSS class names of the clicked element (and its ancestors) — used to tell
  // apart identical copy that lives in different components.
  const hints = Array.isArray(payload.hints)
    ? payload.hints
        .map((h) => String(h))
        .filter((h) => /^[A-Za-z][A-Za-z0-9_-]{2,}$/.test(h))
        .slice(0, 24)
    : [];

  const fromNorm = squash(from);
  const slots = await scan();

  if (fromBlank) {
    // The user clicked a line that was cleared earlier — find that slot again.
    const blanks = slots.filter(
      (slot) => String(slot.value).includes(BLANK) && squash(slot.value) === '',
    );
    if (!blanks.length) {
      return { code: 404, message: '没有找到已清空的那一行。' };
    }
    const byBlankFile = new Map();
    for (const slot of blanks) {
      byBlankFile.set(slot.file, [...(byBlankFile.get(slot.file) ?? []), slot]);
    }
    let picked = blanks.length === 1 ? blanks[0] : null;
    if (!picked && hints.length) {
      // Field-level: match the clicked element's classes against the classes
      // of the JSX element that renders each blank accessor.
      const classMap = await accessorClasses();
      const contentSrc = await fsp.readFile(CONTENT_FILE, 'utf8');
      const matched = blanks.filter((slot) => {
        if (slot.file !== CONTENT_FILE) return false;
        const keys = accessorPath(contentSrc, slot.start);
        if (!keys) return false;
        return hintsMatchAccessor(hints, classMap.get(keys.join('.')));
      });
      if (matched.length === 1) picked = matched[0];
    }
    if (!picked && hints.length) {
      // File-level: the classes identify the component that was on screen.
      const hinted = [];
      for (const [file, list] of byBlankFile) {
        const src = await fsp.readFile(file, 'utf8');
        if (hints.some((h) => src.includes(h))) hinted.push(list);
      }
      if (hinted.length === 1) picked = hinted[0][0];
    }
    if (!picked) {
      return {
        code: 409,
        message: '页面上有多处已清空的位置，为避免改错地方，请直接改源码。',
        files: [...byBlankFile.keys()].map((f) => path.relative(ROOT, f)),
      };
    }
    const src = await fsp.readFile(picked.file, 'utf8');
    const next = patchSource(src, picked, writeTo);
    await commit(picked.file, next);
    return {
      code: 200,
      message: blank ? '已清空（保留一行空白）' : '已保存',
      file: path.relative(ROOT, picked.file),
      kind: picked.kind,
      blank,
    };
  }

  const hits = slots.filter((slot) => squash(slot.value) === fromNorm);
  if (!hits.length) {
    // Copy split across `<br/>` is one slot per line in the source, but the
    // page hands it back as a single block with newlines. Match the whole run
    // so lines can be added or removed, not just reworded in place.
    if (from.includes('\n')) {
      const want = from.split('\n').map((line) => squash(line)).filter(Boolean);
      if (want.length > 1) {
        const perFile = new Map();
        for (const slot of slots) {
          if (slot.kind !== 'jsx-text') continue;
          perFile.set(slot.file, [...(perFile.get(slot.file) ?? []), slot]);
        }
        const found = [];
        for (const [file, list] of perFile) {
          const src = await fsp.readFile(file, 'utf8');
          for (let i = 0; i + want.length <= list.length; i += 1) {
            if (squash(list[i].value) !== want[0]) continue;
            const run = [list[i]];
            const gaps = [];
            for (let k = 1; k < want.length; k += 1) {
              const prev = run[run.length - 1];
              const nextSlot = list[i + k];
              const gap = src.slice(prev.end, nextSlot.start);
              if (!/^\s*<br\s*\/?>\s*$/.test(gap)) break;
              if (squash(nextSlot.value) !== want[k]) break;
              gaps.push(gap);
              run.push(nextSlot);
            }
            if (run.length === want.length) found.push({ file, src, run, gaps });
          }
        }
        let pick = found.length === 1 ? found[0] : null;
        if (!pick && found.length > 1 && hints.length) {
          const hinted = found.filter((item) => hints.some((h) => item.src.includes(h)));
          if (hinted.length === 1) pick = hinted[0];
        }
        if (found.length > 1 && !pick) {
          return {
            code: 409,
            message: '页面上有多段相同的分行文字，为避免改错地方，请直接改源码。',
          };
        }
        if (pick) {
          const lines = to.split('\n').map((line) => line.trim()).filter(Boolean);
          let body = '';
          for (let k = 0; k < lines.length; k += 1) {
            if (k > 0) body += k - 1 < pick.gaps.length ? pick.gaps[k - 1] : '<br />';
            body += jsxLine(lines[k]);
          }
          const last = pick.run[pick.run.length - 1];
          const nextSrc = pick.src.slice(0, pick.run[0].start) + body + pick.src.slice(last.end);
          await commit(pick.file, nextSrc);
          return {
            code: 200,
            message: '已保存',
            file: path.relative(ROOT, pick.file),
            kind: 'jsx-text',
            lines: lines.length,
          };
        }
      }
    }

    // The copy may be partly dynamic, e.g. `{profile.brand} / SELECTED WORK`.
    const owners = slots
      .filter((slot) => {
        const value = squash(slot.value);
        return value.length > 2 && fromNorm.includes(value);
      })
      .sort((a, b) => squash(b.value).length - squash(a.value).length);
    const toNorm = squash(to);

    // Pass 1: dynamic parts kept as-is — rewrite only the literal slice.
    for (const owner of owners) {
      const piece = squash(owner.value);
      const at = fromNorm.indexOf(piece);
      if (at < 0) continue;
      const prefix = fromNorm.slice(0, at);
      const suffix = fromNorm.slice(at + piece.length);
      if (!toNorm.startsWith(prefix) || !toNorm.endsWith(suffix)) continue;

      const src = await fsp.readFile(owner.file, 'utf8');
      const slotRaw = src.slice(owner.start, owner.end);
      const lead = (slotRaw.match(/^\s*/) ?? [''])[0];
      const replacement =
        lead + toNorm.slice(prefix.length, toNorm.length - suffix.length || undefined);
      if (!replacement.trim() && !blank) continue;

      const next = patchSource(src, owner, replacement);
      await commit(owner.file, next);
      return {
        code: 200,
        message: '已保存',
        file: path.relative(ROOT, owner.file),
        kind: owner.kind,
        partial: true,
      };
    }

    // Pass 2: the dynamic part itself was edited — bake the whole rendered
    // line into the source as one literal so the page shows exactly what
    // the user typed.
    const hintedFiles = new Set();
    if (hints.length) {
      for (const file of new Set(owners.map((o) => o.file))) {
        const src = await fsp.readFile(file, 'utf8');
        if (hints.some((h) => src.includes(h))) hintedFiles.add(file);
      }
    }
    const ordered = hintedFiles.size
      ? [...owners].sort(
          (a, b) => Number(hintedFiles.has(b.file)) - Number(hintedFiles.has(a.file)),
        )
      : owners;
    for (const owner of ordered) {
      if (owner.kind !== 'jsx-text') continue;
      const piece = squash(owner.value);
      const at = fromNorm.indexOf(piece);
      if (at < 0) continue;
      const prefix = fromNorm.slice(0, at);
      const suffix = fromNorm.slice(at + piece.length);
      if (prefix && suffix) continue; // only handle "dynamic + literal" shape

      const src = await fsp.readFile(owner.file, 'utf8');
      const exprStart = expressionStartBefore(src, owner.start);
      if (exprStart == null) continue;
      const chunk = blank ? "{'\u005Cu00A0'}" : `{${JSON.stringify(toNorm)}}`;
      const next = src.slice(0, exprStart) + chunk + src.slice(owner.end);
      await commit(owner.file, next);
      return {
        code: 200,
        message: blank ? '已清空（保留一行空白）' : '已保存（动态部分一并写成了固定文字）',
        file: path.relative(ROOT, owner.file),
        kind: owner.kind,
        baked: true,
      };
    }

    const loose = slots.filter(
      (slot) => squash(slot.value).length > fromNorm.length && squash(slot.value).includes(fromNorm),
    );
    if (loose.length) {
      const shortest = loose.sort((a, b) => a.value.length - b.value.length)[0];
      return {
        code: 409,
        message: '这句话里只有一部分能单独改，请点击完整的那一句再试。',
        hint: squash(shortest.value).slice(0, 60),
      };
    }
    return {
      code: 404,
      stale: true,
      message: '这句在源码里没有对应的原文：可能是自动生成的数字，也可能页面文字和源码不一致。刷新页面后再试，若仍不行说明它是自动生成的。',
    };
  }

  // Prefer content.ts, then files where the string is unambiguous.
  const byFile = new Map();
  for (const slot of hits) {
    const list = byFile.get(slot.file) ?? [];
    list.push(slot);
    byFile.set(slot.file, list);
  }

  const wantWork = payload.workId ? String(payload.workId) : '';
  const wantField = payload.field ? String(payload.field) : '';
  const wantArray = payload.owner ? String(payload.owner) : '';
  const srcCache = new Map();
  const readSrc = async (file) => {
    if (!srcCache.has(file)) srcCache.set(file, await fsp.readFile(file, 'utf8'));
    return srcCache.get(file);
  };

  // Resolution order matters. The element the user actually clicked knows best,
  // so its declared identity and CSS classes are consulted BEFORE the generic
  // "content.ts wins" default. Otherwise a heading like "Practice" in
  // ResumeDetails.tsx would silently rewrite the same word in content.ts.
  let chosen = null;

  // 1) The element named where it lives: array + id + property
  //    (`data-oa-array` / `data-oa-work` / `data-oa-field`). Ids repeat across
  //    arrays, so all three together are what makes a slot unique.
  if (wantWork || wantField || wantArray) {
    const order = [...byFile.keys()].sort(
      (a, b) => Number(b === CONTENT_FILE) - Number(a === CONTENT_FILE),
    );
    for (const file of order) {
      const src = await readSrc(file);
      const exact = hits.filter((hit) => {
        if (hit.file !== file) return false;
        if (wantField && fieldKey(src, hit.start) !== wantField) return false;
        if (wantWork && ownerEntryId(src, hit.start) !== wantWork) return false;
        if (wantArray && arrayNameAt(src, hit.start) !== wantArray) return false;
        return true;
      });
      if (exact.length === 1) {
        chosen = exact[0];
        break;
      }
    }
  }

  // 1b) Only the field is known (no owner id) — accept it if unique on its own.
  if (!chosen && wantField) {
    for (const file of byFile.keys()) {
      const src = await readSrc(file);
      const byField = hits.filter((hit) => hit.file === file && fieldKey(src, hit.start) === wantField);
      if (byField.length === 1) {
        chosen = byField[0];
        break;
      }
    }
  }

  // 2) The clicked element's CSS classes point at exactly one rendering file.
  if (!chosen && hints.length) {
    const hinted = [];
    for (const [file, list] of byFile) {
      const src = await readSrc(file);
      if (hints.some((h) => src.includes(h))) hinted.push(list);
    }
    if (hinted.length === 1) chosen = hinted[0][0];
  }

  // 3) Default: content.ts, then any file where the string is unambiguous.
  if (!chosen) {
    chosen = hits.find((slot) => slot.file === CONTENT_FILE && byFile.get(slot.file).length === 1);
    if (!chosen) {
      const unique = [...byFile.entries()].filter(([, list]) => list.length === 1);
      if (unique.length === 1) chosen = unique[0][1][0];
    }
  }
  if (!chosen && hints.length) {
    // Same copy several times inside one file (e.g. two identical strings in
    // content.ts). Trace which field the clicked element actually renders.
    const classMap = await accessorClasses();
    const contentSrc = byFile.has(CONTENT_FILE) ? await fsp.readFile(CONTENT_FILE, 'utf8') : null;
    if (contentSrc) {
      const matched = hits.filter((hit) => {
        if (hit.file !== CONTENT_FILE) return false;
        const keys = accessorPath(contentSrc, hit.start);
        if (!keys) return false;
        return hintsMatchAccessor(hints, classMap.get(keys.join('.')));
      });
      if (matched.length === 1) chosen = matched[0];
    }
  }
  if (!chosen) {
    // Keep a trace of what the page actually sent: this failure is the one the
    // user hits most often, and the message alone never says which copy it was.
    await logEdit({
      event: 'text-ambiguous',
      from: from.slice(0, 300),
      to: to.slice(0, 120),
      workId: wantWork,
      field: wantField,
      owner: wantArray,
      hints,
      files: [...byFile.entries()].map(([f, list]) => ({
        file: path.relative(ROOT, f),
        count: list.length,
        values: list.slice(0, 3).map((slot) => String(slot.value).slice(0, 80)),
        identity: list.slice(0, 3).map((slot) => {
          const source = fs.readFileSync(f, 'utf8');
          return {
            array: arrayNameAt(source, slot.start),
            id: ownerEntryId(source, slot.start),
            field: fieldKey(source, slot.start),
          };
        }),
      })),
    });
    return {
      code: 409,
      message: `这段文案在 ${byFile.size} 个文件里都出现了，为避免改错地方，请直接改源码。`,
      files: [...byFile.keys()].map((f) => path.relative(ROOT, f)),
    };
  }

  const file = chosen.file;
  const src = await fsp.readFile(file, 'utf8');
  // The offsets came from a scan of this file. If anything moved in between,
  // writing would shred the source — refuse instead.
  const raw = src.slice(chosen.start, chosen.end);
  // A quoted slot must never contain markup: that means the offsets bracket
  // JSX rather than copy, and rewriting them would corrupt the component.
  if (chosen.kind !== 'jsx-text' && MARKUP_LIKE.test(raw.slice(1, -1))) {
    return { code: 409, message: '这段文字夹在标签之间，暂不能直接改，请刷新页面后重试。' };
  }
  const stillMatches = chosen.kind === 'jsx-text'
    ? squash(raw) === squash(chosen.value)
    : raw.length >= 2 && unescapeLiteral(raw.slice(1, -1)) === chosen.value;
  if (!stillMatches) {
    return { code: 409, message: '源码位置已变化，请刷新页面后重试。' };
  }
  let next = patchSource(src, chosen, writeTo);
  let released = null;

  // Renaming a reason's `id` also renames the reference the chapter keeps to it
  // (`reasonIds` in modules.ts). Without that the entry would vanish from the
  // page the moment the number is edited.
  const editedField = chosen.kind === 'jsx-text' ? null : fieldKey(src, chosen.start);
  const editedArray = chosen.kind === 'jsx-text' ? null : arrayNameAt(src, chosen.start);
  const renamingReason = file === CONTENT_FILE && editedField === 'id' && editedArray === 'reasons';
  if (renamingReason) {
    const newId = squash(writeTo);
    if (!newId) return { code: 409, message: '编号不能为空。' };
    const taken = reasonIdsIn(src).filter((id) => id !== chosen.value);
    if (taken.includes(newId)) {
      // A number can be held by an entry no chapter displays. Nothing on the
      // page leads to that entry, so blocking here would make the number
      // permanently unreachable — move it aside and let the rename through.
      if (displayedReasonIds().includes(newId)) {
        return {
          code: 409,
          message: `编号 ${newId} 正被页面上另一段使用，先把那一段改成别的数字，或换一个数字。`,
        };
      }
      const free = freeReasonId(reasonIdsIn(src));
      const holder = free
        ? reasonIdSlots(next).find((slot) => slot.id === newId && slot.literalStart !== chosen.start)
        : null;
      if (!holder) return { code: 409, message: `编号 ${newId} 已经被另一段用掉了，换一个数字。` };
      next = `${next.slice(0, holder.literalStart)}'${free}'${next.slice(holder.literalStart + newId.length + 2)}`;
      released = { from: newId, to: free };
    }
    if (dryRun) {
      return {
        code: 200,
        message: released ? `可保存（${released.from} 会让给这一段，看不见的那条顺延为 ${released.to}）` : '可保存',
        file: path.relative(ROOT, file),
        kind: chosen.kind,
        dryRun,
      };
    }
  }

  await commit(file, next);
  if (renamingReason) await renameReasonRefs(chosen.value, squash(writeTo));
  return {
    code: 200,
    message: dryRun
      ? '可保存'
      : released
        ? `已保存（原编号 ${released.from} 属于页面上看不到的一条，已顺延为 ${released.to}）`
        : blank
          ? '已清空（保留一行空白）'
          : '已保存',
    file: path.relative(ROOT, file),
    kind: chosen.kind,
    count: byFile.get(file).length,
    blank,
    dryRun,
  };
}

// ---------------------------------------------------------------- image sizing

function imageSize(buf, ext) {
  try {
    if (ext === '.png' && buf.length > 24) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (ext === '.gif' && buf.length > 10) {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    if ((ext === '.jpg' || ext === '.jpeg') && buf.length > 4) {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) {
          i += 1;
          continue;
        }
        const marker = buf[i + 1];
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
    if (ext === '.webp' && buf.length > 30) {
      const tag = buf.toString('ascii', 12, 16);
      if (tag === 'VP8 ') {
        return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      }
      if (tag === 'VP8L') {
        const bits = buf.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      if (tag === 'VP8X') {
        return {
          width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)),
          height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)),
        };
      }
    }
    if (ext === '.svg') {
      const head = buf.toString('utf8', 0, 4096);
      const vb = head.match(/viewBox\s*=\s*["']\s*(-?[\d.]+)[ ,]+(-?[\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/i);
      if (vb) return { width: Math.round(Number(vb[3])), height: Math.round(Number(vb[4])) };
      const w = head.match(/\bwidth\s*=\s*["'](\d+)/i);
      const h = head.match(/\bheight\s*=\s*["'](\d+)/i);
      if (w && h) return { width: Number(w[1]), height: Number(h[1]) };
    }
  } catch {
    /* fall through */
  }
  return null;
}

// --------------------------------------------------------------- asset handling

// Chrome and Firefox ship no H.265 decoder, so an HEVC clip lands on the page as
// a black box that never starts — the file is fine, the browser just cannot read
// it. Instead of turning the user away, convert it here with the ffmpeg that
// ships inside Jianying / CapCut, which is the very build they export with.
function looksLikeHevc(buf) {
  const head = buf.subarray(0, Math.min(buf.length, 65536)).toString('latin1');
  return head.includes('hvc1') || head.includes('hev1');
}

function runProcess(bin, args, timeoutMs) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try {
      child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ ok: false, output: String(error?.message ?? error) });
      return;
    }
    const collect = (chunk) => {
      out += chunk.toString();
      if (out.length > 12000) out = out.slice(-12000);
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      resolve({ ok: false, output: 'timeout' });
    }, timeoutMs);
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, output: String(error?.message ?? error) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, output: out });
    });
  });
}

let ffmpegProbe;

// A hardware encoder is fast but spends the same bitrate worse than x264, and
// the video it produced for a nine-minute cut was unreadable at 900 kbps. The
// bundled x264 build is tried first; the editor's own ffmpeg is the fallback.
const X264_FFMPEG = path.join(os.homedir(), '.workbuddy', 'binaries', 'ffmpeg-x264', 'ffmpeg.exe');

async function findFfmpeg() {
  if (ffmpegProbe) return ffmpegProbe;
  ffmpegProbe = (async () => {
    const candidates = [];
    if (process.env.FFMPEG_PATH) candidates.push(process.env.FFMPEG_PATH);
    candidates.push(X264_FFMPEG);
    const local = process.env.LOCALAPPDATA;
    if (local) {
      const apps = path.join(local, 'JianyingPro', 'Apps');
      try {
        const versions = (await fsp.readdir(apps)).sort().reverse();
        for (const version of versions) {
          const bin = path.join(apps, version, 'ffmpeg.exe');
          if (fs.existsSync(bin)) {
            candidates.push(bin);
            break;
          }
        }
      } catch {
        /* not installed — fall through to PATH */
      }
    }
    candidates.push('ffmpeg');
    for (const bin of candidates) {
      if (bin !== 'ffmpeg' && !fs.existsSync(bin)) continue;
      const res = await runProcess(bin, ['-hide_banner', '-version'], 15000);
      if (res.ok) return bin;
    }
    return null;
  })();
  return ffmpegProbe;
}

// x264 first: at the same bitrate it keeps detail the hardware encoders smear.
const H264_ORDER = ['libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'libopenh264'];

async function pickH264Encoders(bin) {
  const res = await runProcess(bin, ['-hide_banner', '-encoders'], 20000);
  return H264_ORDER.filter((name) => new RegExp(`\\b${name}\\b`).test(res.output));
}

// Returns { buffer } on success, or { reason } explaining why it could not.
async function transcodeHevc(buf, ext) {
  const bin = await findFfmpeg();
  if (!bin) return { reason: '本机没找到 ffmpeg' };
  const encoders = await pickH264Encoders(bin);
  if (!encoders.length) return { reason: 'ffmpeg 里没有可用的 H.264 编码器' };

  await fsp.mkdir(TMP_DIR, { recursive: true });
  const stamp = `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  const input = path.join(TMP_DIR, `in-${stamp}${ext}`);
  const output = path.join(TMP_DIR, `out-${stamp}.mp4`);
  const errors = [];
  try {
    await fsp.writeFile(input, buf);
    // A fixed 3500k target turned a nine-minute cut into 240 MB — over the
    // 100 MB a single file may take on GitHub. Read the duration instead and
    // spend at most ~90 MB of video, whatever the clip's length.
    const probe = await runProcess(bin, ['-hide_banner', '-i', input], 30000);
    const dur = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(probe.output);
    const seconds = dur ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : 0;
    const capBps = seconds > 0
      ? Math.max(800_000, Math.min(6_000_000, Math.floor((90 * 1024 * 1024 * 8 * 0.95) / seconds)))
      : 3_000_000;
    const capK = Math.round(capBps / 1000);
    for (const encoder of encoders) {
      // Constrained CRF for x264: quality follows the scene, the cap keeps the
      // file portable. The hardware encoders only get a byte budget.
      const rate = encoder === 'libx264'
        ? ['-crf', '23', '-preset', 'medium', '-maxrate', `${capK}k`, '-bufsize', `${capK * 2}k`]
        : ['-b:v', `${capK}k`, '-maxrate', `${Math.round(capBps * 1.15 / 1000)}k`, '-bufsize', `${Math.round(capBps * 2.3 / 1000)}k`];
      const args = [
        '-hide_banner', '-y', '-i', input,
        '-c:v', encoder, ...rate,
        '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
        output,
      ];
      const res = await runProcess(bin, args, 15 * 60 * 1000);
      if (res.ok) {
        const converted = await fsp.readFile(output);
        if (converted.length) return { buffer: converted, encoder };
        errors.push(`${encoder}: 输出为空`);
      } else {
        errors.push(`${encoder}: ${res.output.split('\n').slice(-2).join(' ').slice(0, 200)}`);
      }
      await fsp.rm(output, { force: true });
    }
    return { reason: errors.join(' | ') };
  } finally {
    await fsp.rm(input, { force: true }).catch(() => {});
    await fsp.rm(output, { force: true }).catch(() => {});
  }
}

async function logUpload(entry) {
  try {
    await fsp.appendFile(UPLOAD_LOG, `${new Date().toISOString()} ${JSON.stringify(entry)}\n`);
  } catch {
    /* a missing log must never break an upload */
  }
}

async function logEdit(entry) {
  try {
    await fsp.appendFile(EDIT_LOG, `${new Date().toISOString()} ${JSON.stringify(entry)}\n`);
  } catch {
    /* a missing log must never break a save */
  }
}

// A name that survives the filesystem and the URL. Chinese file names used to be
// stripped down to just `.mp4`, which wrote a hidden file nothing could load.
function assetName(rawName, fallbackSeed) {
  const ext = path.extname(String(rawName || '')).toLowerCase();
  const base = path
    .basename(String(rawName || ''), ext)
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '');
  const safe = base.replace(/[^a-zA-Z0-9]/g, '').length >= 3
    ? base
    : `upload-${fallbackSeed}`;
  return { ext, name: `${safe}${ext}` };
}

async function md5File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('md5');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function fileSizeOf(file) {
  const stat = await fsp.stat(file).catch(() => null);
  return stat ? stat.size : 0;
}

// Re-encode a heavy clip to something a page can actually stream: H.264, at most
// 1080p on the long edge, audio kept. Returns the new file path, or { reason }.
async function compressVideo(srcFile, ext) {
  const bin = await findFfmpeg();
  if (!bin) return { reason: '本机没找到 ffmpeg（装完 ffmpeg 或从剪映目录运行即可）' };
  const encoders = await pickH264Encoders(bin);
  if (!encoders.length) return { reason: 'ffmpeg 里没有可用的 H.264 编码器' };

  await fsp.mkdir(TMP_DIR, { recursive: true });
  const stamp = `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
  const output = path.join(TMP_DIR, `web-${stamp}.mp4`);
  // Fit inside 1920×1920 without ever upscaling a small clip, then pad to even
  // dimensions — yuv420p rejects odd ones.
  const filter = 'scale=w=1920:h=1920:force_original_aspect_ratio=decrease:flags=lanczos,pad=ceil(iw/2)*2:ceil(ih/2)*2';
  const errors = [];
  for (const encoder of encoders) {
    const args = [
      '-hide_banner', '-y', '-i', srcFile,
      '-vf', filter,
      '-c:v', encoder,
      ...(encoder.startsWith('lib') ? ['-preset', 'veryfast', '-crf', '24'] : []),
      '-b:v', '4000k', '-maxrate', '4500k', '-bufsize', '9000k',
      '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      output,
    ];
    const res = await runProcess(bin, args, 30 * 60 * 1000);
    if (res.ok && (await fileSizeOf(output)) > 0) return { file: output, encoder };
    errors.push(`${encoder}: ${res.output.split('\n').slice(-2).join(' ').slice(0, 200)}`);
    await fsp.rm(output, { force: true }).catch(() => {});
  }
  return { reason: errors.join(' | ') };
}

// Everything that lands in public/assets/template comes through here. Small files
// are moved as-is; big or HEVC clips are re-encoded first, so the site never
// ships a gigabyte of video.
async function saveAssetFromFile(rawName, tempFile, opts = {}) {
  const bytes = await fileSizeOf(tempFile);
  const allowAny = Boolean(opts.allowAny);
  const { ext, name: initial } = assetName(rawName, (await md5File(tempFile)).slice(0, 10));
  const allowed = allowAny ? new Set([...MEDIA_EXT, ...DOC_EXT]) : MEDIA_EXT;
  if (!allowed.has(ext)) {
    return allowAny
      ? { code: 400, message: `这个类型（${ext || '无扩展名'}）暂不支持。可以传 PDF / Word / PPT / Excel / 图片 / 视频 / 压缩包。` }
      : { code: 400, message: '只接受图片（svg / png / jpg / webp / gif / avif）或视频（mp4 / webm / mov / m4v / ogv）。' };
  }
  if (!bytes) return { code: 400, message: '文件内容为空。' };
  if (bytes > MAX_RAW_BYTES) {
    return { code: 413, message: `这个文件 ${(bytes / 1073741824).toFixed(2)}GB，超过 2GB 上限。` };
  }

  const isVideo = VIDEO_EXT.has(ext);
  const isModernContainer = ['.mp4', '.mov', '.m4v'].includes(ext);
  const head = await readHead(tempFile, 65536);
  const hevc = isVideo && isModernContainer && looksLikeHevc(head);

  let source = tempFile;
  let name = initial;
  let compressed = null;
  if (isVideo && (hevc || bytes > COMPRESS_OVER_BYTES)) {
    const converted = await compressVideo(tempFile, ext);
    if (!converted.file) {
      await logUpload({
        event: hevc ? 'hevc-failed' : 'compress-failed',
        name: rawName,
        bytes,
        reason: converted.reason,
      });
      return hevc
        ? {
            code: 415,
            message: `这个视频是 H.265 / HEVC 编码，浏览器放不出来，自动转码也没成功（${converted.reason ?? '未知原因'}）。请在剪辑软件里把编码改成 H.264（AVC）再导出。`,
          }
        : {
            code: 415,
            message: `这个视频 ${Math.round(bytes / 1048576)}MB，压缩没成功（${converted.reason ?? '未知原因'}）。请在剪辑软件里导出 1080p、H.264 的版本再传。`,
          };
    }
    source = converted.file;
    compressed = { before: bytes, after: await fileSizeOf(converted.file), encoder: converted.encoder };
    name = `${initial.slice(0, -ext.length)}-web.mp4`;
  }

  await fsp.mkdir(ASSET_DIR, { recursive: true });
  // Never silently overwrite an older upload that shares the name.
  const target = path.join(ASSET_DIR, name);
  if (fs.existsSync(target)) {
    const same = (await fileSizeOf(target)) === (await fileSizeOf(source));
    const identical = same && (await md5File(target)) === (await md5File(source));
    if (!identical) {
      const hash = (await md5File(source)).slice(0, 8);
      name = `${name.slice(0, -path.extname(name).length)}-${hash}${path.extname(name)}`;
    }
  }
  const finalPath = path.join(ASSET_DIR, name);
  if (path.resolve(source) !== path.resolve(finalPath)) {
    await fsp.copyFile(source, finalPath);
  }

  // The browser measures videos for us, because the server can only read pixel
  // headers from still formats. A compressed clip is smaller than what the
  // browser saw, so scale the reported box by the same long-edge limit.
  const width = Number(opts.width);
  const height = Number(opts.height);
  let finalSize = width > 0 && height > 0 ? { width: Math.round(width), height: Math.round(height) } : { width: 0, height: 0 };
  if (!finalSize.width && IMAGE_EXT.has(ext)) {
    finalSize = imageSize(await fsp.readFile(finalPath), ext);
  }
  if (compressed && finalSize.width > 0) {
    const long = Math.max(finalSize.width, finalSize.height);
    if (long > 1920) {
      const ratio = 1920 / long;
      finalSize = {
        width: Math.round((finalSize.width * ratio) / 2) * 2,
        height: Math.round((finalSize.height * ratio) / 2) * 2,
      };
    }
  }

  const finalBytes = await fileSizeOf(finalPath);
  return {
    code: 200,
    url: `/assets/template/${name}`,
    size: finalSize,
    name,
    bytes: finalBytes,
    compressed: compressed
      ? { before: compressed.before, after: compressed.after, encoder: compressed.encoder }
      : null,
    message: compressed
      ? `已自动压缩：${Math.round(compressed.before / 1048576)}MB → ${Math.round(compressed.after / 1048576)}MB（1080p H.264）`
      : undefined,
  };
}

async function readHead(file, length) {
  const handle = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buf, 0, length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

// Small payloads (base64 posters) still arrive as a string; write them out and
// reuse the file-based path so there is only one place that decides anything.
async function saveAssetBuffer(rawName, buf, size = {}) {
  if (buf.length > MAX_UPLOAD_BYTES) return { code: 413, message: '文件超过 80MB，请先压缩一下。' };
  await fsp.mkdir(TMP_DIR, { recursive: true });
  const temp = path.join(TMP_DIR, `up-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}${path.extname(String(rawName || ''))}`);
  await fsp.writeFile(temp, buf);
  try {
    return await saveAssetFromFile(rawName, temp, { width: size.width, height: size.height });
  } finally {
    await fsp.rm(temp, { force: true }).catch(() => {});
  }
}

async function saveAsset(payload) {
  const base64 = String(payload.base64 ?? '');
  if (!base64) return { code: 400, message: '缺少文件名或数据。' };
  const buf = Buffer.from(base64, 'base64');
  if (buf.length > MAX_UPLOAD_BYTES) return { code: 413, message: '文件超过 80MB，请先压缩一下。' };
  return saveAssetBuffer(payload.name, buf, { width: payload.width, height: payload.height });
}

async function replaceAssetRef(payload) {
  const fromName = String(payload.from ?? '').split('/').pop();
  const toName = String(payload.to ?? '').split('/').pop();
  const size = payload.size;
  if (!fromName || !toName) return { code: 400, message: '缺少图片文件名。' };

  const src = await fsp.readFile(CONTENT_FILE, 'utf8');
  const idx = src.indexOf(fromName);
  if (idx < 0) return { code: 404, message: `content.ts 里没有引用 ${fromName}。` };

  let next = src;
  if (size && size.width > 0 && size.height > 0) {
    const start = src.lastIndexOf('{', idx);
    const end = src.indexOf('}', idx);
    if (start >= 0 && end > start) {
      const block = src.slice(start, end + 1);
      const patched = block
        .replace(/(\bwidth:\s*)(\d+)/, `$1${Math.round(size.width)}`)
        .replace(/(\bheight:\s*)(\d+)/, `$1${Math.round(size.height)}`);
      next = src.slice(0, start) + patched + src.slice(end + 1);
    }
  }
  next = next.split(fromName).join(toName);
  await backup(CONTENT_FILE);
  await writeFileRetry(CONTENT_FILE, next, 'utf8');
  return { code: 200, message: '已更新 content.ts 中的图片引用' };
}

// ------------------------------------------------- chapter 05 works collection

// The gallery is one entry per page, so "adding a slot" means editing the
// `portfolioWorks` array literal itself. It is rewritten as text to keep the
// author's own formatting — nothing else in content.ts is touched.

const entryId = (entry) => (String(entry).match(/\bid\s*:\s*['"]([^'"]+)['"]/) ?? [])[1] ?? '';

function skipString(text, i) {
  const quote = text[i];
  i += 1;
  while (i < text.length && text[i] !== quote) {
    if (text[i] === '\\') i += 1;
    i += 1;
  }
  return i + 1;
}

const isQuote = (ch) => ch === "'" || ch === '"' || ch === '`';

function worksBlock(src) {
  return arrayBlock(src, 'portfolioWorks');
}

// Locate any `export const <name>: T[] = [ … ];` array and return its bracket
// offsets, so the same entry-splitting code can rewrite portfolioWorks and the
// 02 page's fragmentStories.
function arrayBlock(src, name) {
  const marker = new RegExp(`export\\s+const\\s+${name}[^=]*=\\s*\\[`);
  const found = marker.exec(src);
  if (!found) return null;
  const open = found.index + found[0].length - 1;
  let depth = 0;
  let i = open;
  while (i < src.length) {
    const ch = src[i];
    if (isQuote(ch)) {
      i = skipString(src, i);
      continue;
    }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return { open, close: i };
    }
    i += 1;
  }
  return null;
}

// The brace twin of arrayBlock, for exported objects rather than arrays. The
// resume is one object (`templateResume`) with nested objects inside, so the
// scan counts braces and skips strings — a `}` inside copy must not close it.
function objectBlock(src, name) {
  const marker = new RegExp(`export\\s+const\\s+${name}[^=]*=\\s*\\{`);
  const found = marker.exec(src);
  if (!found) return null;
  const open = found.index + found[0].length - 1;
  let depth = 0;
  let i = open;
  while (i < src.length) {
    const ch = src[i];
    if (isQuote(ch)) {
      i = skipString(src, i);
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return { open, close: i };
    }
    i += 1;
  }
  return null;
}

// Every `id` inside `reasons`, in file order — used to keep the chapter numbers
// unique when one of them is renamed on the page.
function reasonIdsIn(src) {
  const block = arrayBlock(src, 'reasons');
  if (!block) return [];
  const inner = src.slice(block.open + 1, block.close);
  return [...inner.matchAll(/\bid\s*:\s*'([^']*)'/g)].map((match) => match[1]);
}

// Where each `id` literal sits inside `reasons` — the same scan as above, but
// keeping the offsets so one specific occurrence can be rewritten.
function reasonIdSlots(src) {
  const block = arrayBlock(src, 'reasons');
  if (!block) return [];
  const re = /\bid\s*:\s*(['"])([^'"]*)\1/g;
  re.lastIndex = block.open;
  const out = [];
  let match;
  while ((match = re.exec(src)) && match.index < block.close) {
    out.push({ literalStart: match.index + match[0].length - match[2].length - 2, id: match[2] });
  }
  return out;
}

// The smallest number nobody holds — the one an invisible entry is moved to
// when the user asks for the number it happens to be sitting on.
function freeReasonId(used) {
  const taken = new Set(used);
  for (let n = 1; n <= 99; n += 1) {
    const id = String(n).padStart(2, '0');
    if (!taken.has(id)) return id;
  }
  return null;
}

// Numbers a chapter actually shows (`reasonIds` in modules.ts). An id missing
// from this list belongs to an entry no page displays, so the page gives the
// user no way to reach it — its number must not be a dead end.
function displayedReasonIds() {
  try {
    const src = fs.readFileSync(path.join(ROOT, 'components', 'archive', 'modules.ts'), 'utf8');
    return [...src.matchAll(/reasonIds\s*:\s*\[([^\]]*)\]/g)]
      .flatMap((match) => [...match[1].matchAll(/(['"])([^'"]*)\1/g)].map((x) => x[2]));
  } catch {
    return [];
  }
}

// A chapter lists the reason ids it shows (`reasonIds: ['02', '04']`). Renaming a
// number must carry that reference along, otherwise the paragraph disappears.
async function renameReasonRefs(oldId, newId) {
  if (!oldId || !newId || oldId === newId) return;
  const file = path.join(ROOT, 'components', 'archive', 'modules.ts');
  if (!fs.existsSync(file)) return;
  const src = await fsp.readFile(file, 'utf8');
  const token = new RegExp(`(['"])${escapeRegExp(oldId)}\\1`);
  const next = src.replace(/reasonIds\s*:\s*\[[^\]]*\]/g, (segment) =>
    segment.replace(token, `'${newId}'`),
  );
  if (next === src) return;
  await backup(file);
  await writeFileRetry(file, next, 'utf8');
}

function splitEntries(inner) {  const out = [];
  let depth = 0;
  let start = -1;
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i];
    if (isQuote(ch)) {
      i = skipString(inner, i);
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        out.push(inner.slice(start, i + 1));
        start = -1;
      }
    }
    i += 1;
  }
  return out;
}

const joinEntries = (entries) =>
  `\n${entries.map((entry) => `  ${entry}`).join(',\n')}${entries.length ? ',\n' : ''}`;

async function readWorks() {
  const src = await fsp.readFile(CONTENT_FILE, 'utf8');
  const block = worksBlock(src);
  if (!block) return null;
  return { src, block, entries: splitEntries(src.slice(block.open + 1, block.close)) };
}

async function writeWorks(entries) {
  const state = await readWorks();
  if (!state) return { code: 500, message: 'content.ts 里找不到 portfolioWorks 数组。' };
  const next =
    state.src.slice(0, state.block.open + 1) + joinEntries(entries) + state.src.slice(state.block.close);
  await backup(CONTENT_FILE);
  await writeFileRetry(CONTENT_FILE, next, 'utf8');
  return { code: 200 };
}

const tsQuote = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function setField(entry, field, expr) {
  const re = new RegExp(`(\\b${field}\\s*:\\s*)([^,\\n}]+)`);
  if (re.test(entry)) return entry.replace(re, `$1${expr}`);
  const tail = entry.match(/\n([ \t]*)\}\s*$/);
  const indent = tail ? tail[1] : '  ';
  const head = entry.replace(/\n[ \t]*\}\s*$/, '').replace(/,\s*$/, '');
  return `${head},\n    ${field}: ${expr},\n${indent}}`;
}

// A whole array on one line (`pictures: [a, b]`). setField cannot do this: its
// value pattern stops at the first comma, which would leave half of the old
// list behind.
function setArrayField(entry, field, exprs) {
  const re = new RegExp(`(\\n[ \\t]*${field}\\s*:\\s*)\\[[^\\]]*\\]`);
  const expr = `[${exprs.join(', ')}]`;
  if (re.test(entry)) return entry.replace(re, `$1${expr}`);
  return setField(entry, field, expr);
}

function dropField(entry, field) {
  const re = new RegExp(`\\n[ \\t]*${field}\\s*:[^\\n]*`);
  return re.test(entry) ? entry.replace(re, '') : entry;
}

function buildEntry({ id, title, image, video, poster, width, height }) {
  const lines = [
    `    id: '${id}',`,
    `    category: 'illustration',`,
    `    title: ${tsQuote(title)},`,
    `    caption: '',`,
    `    image: workAsset('${image}'),`,
    `    thumbnail: workAsset('${poster || image}'),`,
  ];
  if (video) lines.push(`    video: workAsset('${video}'),`);
  if (poster) lines.push(`    poster: workAsset('${poster}'),`);
  lines.push(`    alt: ${tsQuote(title)},`, `    width: ${Math.round(width)},`, `    height: ${Math.round(height)},`);
  return `{\n${lines.join('\n')}\n  }`;
}

function uniqueId(entries) {
  const taken = new Set(entries.map(entryId));
  const base = `work-${Date.now().toString(36)}`;
  let id = base;
  let n = 1;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
}

async function addWork(payload) {
  const state = await readWorks();
  if (!state) return { code: 500, message: 'content.ts 里找不到 portfolioWorks 数组。' };
  const kind = payload.kind === 'video' ? 'video' : 'image';
  const file = String(payload.file ?? '').split('/').pop();
  const poster = payload.poster ? String(payload.poster).split('/').pop() : '';
  if (!file) return { code: 400, message: '缺少文件名。' };
  const width = Number(payload.width) || 1200;
  const height = Number(payload.height) || 900;
  const entry = buildEntry({
    id: uniqueId(state.entries),
    title: String(payload.title ?? '').trim() || 'Untitled',
    image: kind === 'video' ? poster || file : file,
    video: kind === 'video' ? file : '',
    poster: kind === 'video' ? poster : '',
    width,
    height,
  });
  const afterId = payload.afterId ? String(payload.afterId) : '';
  const at = afterId ? state.entries.findIndex((item) => entryId(item) === afterId) : -1;
  const entries = [...state.entries];
  entries.splice(at >= 0 ? at + 1 : entries.length, 0, entry);
  const written = await writeWorks(entries);
  if (written.code !== 200) return written;
  return {
    code: 200,
    message: kind === 'video' ? '已添加视频页' : '已添加图片页',
    count: entries.length,
    index: at >= 0 ? at + 1 : entries.length - 1,
  };
}

async function moveWork(payload) {
  const state = await readWorks();
  if (!state) return { code: 500, message: 'content.ts 里找不到 portfolioWorks 数组。' };
  const id = String(payload.id ?? '');
  const from = state.entries.findIndex((item) => entryId(item) === id);
  if (from < 0) return { code: 404, message: '没有找到这一页。' };
  const last = state.entries.length - 1;
  let to;
  if (payload.target !== undefined && payload.target !== null && payload.target !== '') {
    // Drag & drop: land on an absolute page index.
    const target = Number(payload.target);
    if (!Number.isFinite(target)) return { code: 400, message: '目标位置无效。' };
    to = Math.max(0, Math.min(last, Math.round(target)));
  } else {
    const delta = Number(payload.delta);
    if (!Number.isFinite(delta) || delta === 0) return { code: 404, message: '没有找到这一页。' };
    to = Math.max(0, Math.min(last, from + Math.round(delta)));
  }
  if (to === from) return { code: 200, message: '已经在最前面 / 最后面了', moved: false };
  const entries = [...state.entries];
  const [item] = entries.splice(from, 1);
  entries.splice(to, 0, item);
  const written = await writeWorks(entries);
  if (written.code !== 200) return written;
  return { code: 200, message: `已移动到第 ${to + 1} 页`, moved: true };
}

async function removeWork(payload) {
  const state = await readWorks();
  if (!state) return { code: 500, message: 'content.ts 里找不到 portfolioWorks 数组。' };
  if (state.entries.length <= 1) return { code: 400, message: '至少要保留一页。' };
  const id = String(payload.id ?? '');
  const at = state.entries.findIndex((item) => entryId(item) === id);
  if (at < 0) return { code: 404, message: '没有找到这一页。' };
  const entries = state.entries.filter((_, index) => index !== at);
  const written = await writeWorks(entries);
  if (written.code !== 200) return written;
  return { code: 200, message: '已删除这一页', count: entries.length };
}

async function setWorkMedia(payload) {
  const state = await readWorks();
  if (!state) return { code: 500, message: 'content.ts 里找不到 portfolioWorks 数组。' };
  const file = String(payload.file ?? '').split('/').pop();
  const next = String(payload.next ?? '').split('/').pop();
  const poster = payload.poster ? String(payload.poster).split('/').pop() : '';
  if (!file || !next) return { code: 400, message: '缺少文件名。' };
  const kind = payload.kind === 'video' ? 'video' : 'image';
  const at = state.entries.findIndex((item) => item.includes(`'${file}'`));
  if (at < 0) return { code: 404, message: '这一页不在作品列表里。' };

  let entry = state.entries[at];
  if (kind === 'video') {
    entry = setField(entry, 'video', `workAsset('${next}')`);
    if (poster) {
      entry = setField(entry, 'poster', `workAsset('${poster}')`);
      entry = setField(entry, 'image', `workAsset('${poster}')`);
      entry = setField(entry, 'thumbnail', `workAsset('${poster}')`);
    }
  } else {
    entry = dropField(entry, 'video');
    entry = dropField(entry, 'poster');
    entry = setField(entry, 'image', `workAsset('${next}')`);
    entry = setField(entry, 'thumbnail', `workAsset('${next}')`);
  }
  const width = Number(payload.width);
  const height = Number(payload.height);
  if (width > 0 && height > 0) {
    entry = setField(entry, 'width', String(Math.round(width)));
    entry = setField(entry, 'height', String(Math.round(height)));
  }
  const entries = [...state.entries];
  entries[at] = entry;
  const written = await writeWorks(entries);
  if (written.code !== 200) return written;
  return {
    code: 200,
    message: kind === 'video' ? '这一页已换成视频' : '这一页已换成图片',
    file: path.relative(ROOT, CONTENT_FILE),
  };
}

// The 02 page's "note + media" blocks keep their picture or clip inline rather
// than as a gallery entry, so an empty slot can be filled directly.
// Arrays whose entries can own one piece of media: the 02 page blocks and the
// paragraphs on the 03 page both follow "a note, then its clip".
const MEDIA_ARRAYS = ['fragmentStories', 'reasons'];

async function setStoryMedia(payload) {
  const storyId = String(payload.storyId ?? '');
  if (!storyId) return { code: 400, message: '缺少段落编号。' };
  const arrayName = MEDIA_ARRAYS.includes(String(payload.array)) ? String(payload.array) : 'fragmentStories';
  const src = await fsp.readFile(CONTENT_FILE, 'utf8');
  const block = arrayBlock(src, arrayName);
  if (!block) return { code: 500, message: `content.ts 里找不到 ${arrayName} 数组。` };
  const entries = splitEntries(src.slice(block.open + 1, block.close));
  const at = entries.findIndex((entry) => new RegExp(`id\\s*:\\s*'${escapeRegExp(storyId)}'`).test(entry));
  if (at < 0) return { code: 404, message: `找不到编号为 ${storyId} 的段落。` };

  let entry = entries[at];
  const media = String(payload.media ?? '').split('/').pop();
  const poster = payload.poster ? String(payload.poster).split('/').pop() : '';
  if (!media) {
    entry = setField(entry, 'media', 'null');
    entry = setField(entry, 'poster', 'null');
  } else {
    entry = setField(entry, 'media', `workAsset('${media}')`);
    entry = setField(entry, 'kind', `'${payload.kind === 'video' ? 'video' : 'image'}'`);
    entry = setField(entry, 'poster', poster ? `workAsset('${poster}')` : 'null');
  }
  const width = Number(payload.width);
  const height = Number(payload.height);
  if (width > 0 && height > 0) {
    entry = setField(entry, 'width', String(Math.round(width)));
    entry = setField(entry, 'height', String(Math.round(height)));
  }

  entries[at] = entry;
  const next = src.slice(0, block.open + 1) + joinEntries(entries) + src.slice(block.close);
  await backup(CONTENT_FILE);
  await writeFileRetry(CONTENT_FILE, next, 'utf8');
  return { code: 200, message: '这一段已放好媒体', file: path.relative(ROOT, CONTENT_FILE) };
}

// ---------------------------------------------------- attachment under a paragraph

// The second slot under a paragraph holds a document (script, storyboard sheet,
// PDF) rather than a picture. Stored as three flat fields so the inline patcher
// can write them one by one.
// `templateResume` is one exported object with no id, so a document dropped on
// the resume cannot go through the per-entry scan below. It keeps a single
// document row, so the whole field trio is replaced in place.
async function setResumeFile(payload) {
  const src = await fsp.readFile(CONTENT_FILE, 'utf8');
  const block = objectBlock(src, 'templateResume');
  if (!block) return { code: 500, message: 'content.ts 里找不到 templateResume。' };

  const file = String(payload.file ?? '').split('/').pop();
  const displayName = squash(String(payload.fileName ?? '')) || file;
  const bytes = Number(payload.fileBytes);
  let body = src.slice(block.open + 1, block.close);
  if (!file) {
    body = setField(body, 'file', 'null');
    body = setField(body, 'fileName', 'null');
    body = setField(body, 'fileBytes', '0');
  } else {
    body = setField(body, 'file', `workAsset('${file}')`);
    body = setField(body, 'fileName', tsQuote(displayName));
    body = setField(body, 'fileBytes', Number.isFinite(bytes) && bytes > 0 ? String(Math.round(bytes)) : '0');
  }
  const next = src.slice(0, block.open + 1) + body + src.slice(block.close);

  await backup(CONTENT_FILE);
  await writeFileRetry(CONTENT_FILE, next, 'utf8');
  return { code: 200, message: file ? `简历下面已放好文件：${displayName}` : '已移除简历文件', file: path.relative(ROOT, CONTENT_FILE) };
}

async function setStoryFile(payload) {
  // The resume carries its document row outside any array, so it takes its own
  // path before the id lookup below.
  if (String(payload.array) === 'resume') return setResumeFile(payload);
  const storyId = String(payload.storyId ?? '');
  if (!storyId) return { code: 400, message: '缺少段落编号。' };
  const arrayName = MEDIA_ARRAYS.includes(String(payload.array)) ? String(payload.array) : 'fragmentStories';
  const src = await fsp.readFile(CONTENT_FILE, 'utf8');
  const block = arrayBlock(src, arrayName);
  if (!block) return { code: 500, message: `content.ts 里找不到 ${arrayName} 数组。` };
  const entries = splitEntries(src.slice(block.open + 1, block.close));
  const at = entries.findIndex((entry) => new RegExp(`id\\s*:\\s*'${escapeRegExp(storyId)}'`).test(entry));
  if (at < 0) return { code: 404, message: `找不到编号为 ${storyId} 的段落。` };

  const file = String(payload.file ?? '').split('/').pop();
  const displayName = squash(String(payload.fileName ?? '')) || file;
  const bytes = Number(payload.fileBytes);
  // Two document rows per paragraph: the second one is stored as file2 /
  // fileName2 / fileBytes2 so both can live side by side without an array.
  const suffix = Number(payload.slot) === 2 ? '2' : '';
  const fileField = `file${suffix}`;
  const nameField = `fileName${suffix}`;
  const bytesField = `fileBytes${suffix}`;
  let entry = entries[at];
  if (!file) {
    entry = setField(entry, fileField, 'null');
    entry = setField(entry, nameField, 'null');
    entry = setField(entry, bytesField, '0');
  } else {
    entry = setField(entry, fileField, `workAsset('${file}')`);
    entry = setField(entry, nameField, tsQuote(displayName));
    entry = setField(entry, bytesField, Number.isFinite(bytes) && bytes > 0 ? String(Math.round(bytes)) : '0');
  }

  entries[at] = entry;
  const next = src.slice(0, block.open + 1) + joinEntries(entries) + src.slice(block.close);
  await backup(CONTENT_FILE);
  await writeFileRetry(CONTENT_FILE, next, 'utf8');
  return { code: 200, message: file ? '文件已放到这一段下面' : '已移除文件', file: path.relative(ROOT, CONTENT_FILE) };
}

// ------------------------------------------------------- stills under a paragraph

// The row of pictures under a paragraph. The client sends the complete list
// (what was there + what was just uploaded), so removing one later is the same
// request with one item fewer.
const MAX_PICTURES = 24;

// A still list arrives as full URLs, but only the file name is stored — and
// only for formats the page can actually show. The row takes clips as well as
// stills now, so the filter is the media set, not the image set: dropping a
// fresh .mp4 here used to come back as an empty row.
function pictureNames(list) {
  const names = [];
  for (const item of Array.isArray(list) ? list : []) {
    const name = String(item ?? '').split('/').pop();
    if (!name) continue;
    const dot = name.lastIndexOf('.');
    if (dot < 0 || !MEDIA_EXT.has(name.slice(dot).toLowerCase())) continue;
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

// `templateResume` is a single object, so the "array + id" scan cannot reach it.
// It has one picture row and no id: replace the whole `pictures: [...]` literal.
async function setResumePictures(payload) {
  const src = await fsp.readFile(CONTENT_FILE, 'utf8');
  const block = objectBlock(src, 'templateResume');
  if (!block) return { code: 500, message: 'content.ts 里找不到 templateResume。' };

  const names = pictureNames(payload.pictures);
  if (names.length > MAX_PICTURES) return { code: 400, message: `简历里最多放 ${MAX_PICTURES} 张图片或视频。` };

  const body = src.slice(block.open + 1, block.close);
  const nextBody = setArrayField(body, 'pictures', names.map((name) => `workAsset('${name}')`));
  const next = src.slice(0, block.open + 1) + nextBody + src.slice(block.close);

  await backup(CONTENT_FILE);
  await writeFileRetry(CONTENT_FILE, next, 'utf8');
  return {
    code: 200,
    message: names.length ? `简历里现在有 ${names.length} 项素材` : '已清空图片',
    file: path.relative(ROOT, CONTENT_FILE),
  };
}

async function setStoryPictures(payload) {
  const storyId = String(payload.storyId ?? '');
  if (!storyId) return { code: 400, message: '缺少段落编号。' };
  // The resume is one exported object rather than an entry inside an array, so
  // its stills live on `templateResume.pictures` and need their own write path.
  if (String(payload.array) === 'resume') return setResumePictures(payload);
  const arrayName = MEDIA_ARRAYS.includes(String(payload.array)) ? String(payload.array) : 'fragmentStories';
  const src = await fsp.readFile(CONTENT_FILE, 'utf8');
  const block = arrayBlock(src, arrayName);
  if (!block) return { code: 500, message: `content.ts 里找不到 ${arrayName} 数组。` };
  const entries = splitEntries(src.slice(block.open + 1, block.close));
  const at = entries.findIndex((entry) => new RegExp(`id\\s*:\\s*'${escapeRegExp(storyId)}'`).test(entry));
  if (at < 0) return { code: 404, message: `找不到编号为 ${storyId} 的段落。` };

  // Stills only — a document dropped here belongs in the file row.
  const names = pictureNames(payload.pictures);
  if (names.length > MAX_PICTURES) return { code: 400, message: `一段最多放 ${MAX_PICTURES} 张图片或视频。` };

  let entry = entries[at];
  entry = setArrayField(entry, 'pictures', names.map((name) => `workAsset('${name}')`));

  entries[at] = entry;
  const next = src.slice(0, block.open + 1) + joinEntries(entries) + src.slice(block.close);
  await backup(CONTENT_FILE);
  await writeFileRetry(CONTENT_FILE, next, 'utf8');
  return {
    code: 200,
    message: names.length ? `这一段现在有 ${names.length} 项素材` : '已清空图片',
    file: path.relative(ROOT, CONTENT_FILE),
  };
}

// ------------------------------------------------- per-work annotation boxes

// A work can carry `notes: [...]` — small text boxes drawn over the artwork in
// the lightbox. The whole array is replaced in one request: the client edits
// its local copy (drag / text / style) and posts the final list.
const round2 = (value) => Math.round(Number(value) * 100) / 100;

function notesBlock(notes) {
  if (!Array.isArray(notes) || notes.length === 0) return null;
  const lines = notes.map((note) => {
    const parts = [
      `id: ${JSON.stringify(String(note.id ?? ''))}`,
      `text: ${JSON.stringify(String(note.text ?? ''))}`,
      `x: ${round2(note.x ?? 50)}`,
      `y: ${round2(note.y ?? 50)}`,
    ];
    const size = Number(note.size);
    if (Number.isFinite(size) && size > 0) parts.push(`size: ${Math.round(size)}`);
    const font = String(note.font ?? '').trim();
    if (font) parts.push(`font: ${JSON.stringify(font)}`);
    return `      { ${parts.join(', ')} },`;
  });
  return `    notes: [\n${lines.join('\n')}\n    ],`;
}

function setEntryNotes(entry, block) {
  const lines = entry.split('\n');
  const start = lines.findIndex((line) => /^\s*notes:\s*\[\s*$/.test(line));
  if (start >= 0) {
    let end = start + 1;
    while (end < lines.length && !/^\s*\],\s*$/.test(lines[end])) end += 1;
    lines.splice(start, end - start + 1);
  }
  if (block) {
    let close = lines.length - 1;
    while (close > 0 && !/^\s*\}\s*,?\s*$/.test(lines[close])) close -= 1;
    lines.splice(close, 0, block);
  }
  return lines.join('\n');
}

async function setWorkNotes(payload) {
  const state = await readWorks();
  if (!state) return { code: 500, message: 'content.ts 里找不到 portfolioWorks 数组。' };
  const workId = String(payload.workId ?? '');
  const at = state.entries.findIndex((item) => entryId(item) === workId);
  if (at < 0) return { code: 404, message: '没有找到这一页。' };
  const raw = Array.isArray(payload.notes) ? payload.notes : [];
  const seen = new Set();
  const notes = raw.map((note, index) => {
    let id = String(note?.id ?? '').replace(/[^\w-]/g, '');
    if (!id || seen.has(id)) id = `note-${Date.now().toString(36)}-${index}`;
    seen.add(id);
    return {
      id,
      text: String(note?.text ?? ''),
      x: Math.max(0, Math.min(100, Number(note?.x) || 0)),
      y: Math.max(0, Math.min(100, Number(note?.y) || 0)),
      size: Number(note?.size) > 0 ? Math.round(Number(note.size)) : undefined,
      font: String(note?.font ?? '').trim() || undefined,
    };
  });
  const entries = [...state.entries];
  entries[at] = setEntryNotes(entries[at], notesBlock(notes));
  const written = await writeWorks(entries);
  if (written.code !== 200) return written;
  return {
    code: 200,
    message: notes.length ? `已保存 ${notes.length} 个文字框` : '已清空这一页的文字框',
    count: notes.length,
  };
}

// ------------------------------------------------------- text style overrides

// One rule per line keeps the file trivially parseable and diff-friendly.
// Rules win over the template with `!important` because most template copy is
// sized through calc() custom properties the editor cannot see.
const STYLE_HEADER = '/* ===== rules ===== */';

async function ensureStyleFile() {
  try {
    await fsp.access(STYLE_FILE);
  } catch {
    const header = [
      '/*',
      ' * 用户自定义文字样式 —— 由页面编辑器自动写入，请勿手工排序。',
      ' * 每条规则占一行：  .selector { font-size: 20px; font-family: … }',
      ' */',
      '',
      STYLE_HEADER,
      '',
    ].join('\n');
    await writeFileRetry(STYLE_FILE, header, 'utf8');
  }
}

const cleanStyleValue = (value, fallback = '') => {
  const v = String(value ?? '').replace(/[{};\\]/g, '').trim();
  return v || fallback;
};

// Only the weights a browser can actually render — anything else would make the
// saved rule silently do nothing.
const cleanWeight = (value) => {
  const v = cleanStyleValue(value).toLowerCase();
  return /^(normal|bold|bolder|lighter|[1-9]00)$/.test(v) ? v : '';
};

async function readStyleRules() {
  await ensureStyleFile();
  const src = await fsp.readFile(STYLE_FILE, 'utf8');
  const rules = [];
  for (const line of src.split('\n')) {
    const trimmed = line.trim();
    // Comment lines must never become live rules, even when they look like one.
    if (!trimmed || trimmed.startsWith('/*') || trimmed.startsWith('*')) continue;
    const m = /^(.+?)\s*\{\s*(.*?)\s*\}\s*$/.exec(trimmed);
    if (!m || !trimmed.includes('!important')) continue;
    const selector = m[1].trim();
    const fontSize = (m[2].match(/font-size:\s*([^;]+?)\s*!important/) ?? [])[1] ?? '';
    const fontFamily = (m[2].match(/font-family:\s*([^;]+?)\s*!important/) ?? [])[1] ?? '';
    const fontWeight = (m[2].match(/font-weight:\s*([^;]+?)\s*!important/) ?? [])[1] ?? '';
    if (selector) rules.push({ selector, fontSize, fontFamily, fontWeight });
  }
  return rules;
}

async function saveStyleRule(payload) {
  const selector = String(payload.selector ?? '').trim();
  if (!selector || selector.length > 200 || !/^[A-Za-z.#*][\w\s.,:>()[\]"'=#*+~|-]*$/.test(selector)) {
    return { code: 400, message: '选择器不合法。' };
  }
  const fontSize = cleanStyleValue(payload.fontSize);
  const fontFamily = cleanStyleValue(payload.fontFamily);
  const fontWeight = cleanWeight(payload.fontWeight);
  const decls = [
    fontSize ? `font-size: ${fontSize} !important;` : '',
    fontFamily ? `font-family: ${fontFamily} !important;` : '',
    fontWeight ? `font-weight: ${fontWeight} !important;` : '',
  ].filter(Boolean).join(' ');

  await ensureStyleFile();
  const src = await fsp.readFile(STYLE_FILE, 'utf8');
  const lines = src.split('\n');
  const at = lines.findIndex((line) => line.startsWith(`${selector} {`));
  if (!decls) {
    if (at >= 0) lines.splice(at, 1);
  } else {
    const rule = `${selector} { ${decls} }`;
    if (at >= 0) lines[at] = rule;
    else {
      const header = lines.findIndex((line) => line.trim() === STYLE_HEADER);
      lines.splice(header >= 0 ? header + 1 : lines.length, 0, rule);
    }
  }
  await writeFileRetry(STYLE_FILE, lines.join('\n'), 'utf8');
  return { code: 200, message: decls ? '样式已保存' : '已清除该处样式', rules: await readStyleRules() };
}

// -------------------------------------------------------------------- plugin

export function editServerPlugin() {
  return {
    name: 'open-archive-edit-server',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__edit', async (req, res, next) => {
        const route = (req.url || '').split('?')[0];
        try {
          if (route === '/text' && req.method === 'POST') {
            const out = await saveText(await parseJson(req));
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message, out);
          }
          if (route === '/asset' && req.method === 'POST') {
            const out = await saveAsset(await parseJson(req));
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message);
          }
          if (route === '/asset-raw' && req.method === 'POST') {
            const query = new URL(req.url || '/', 'http://localhost').searchParams;
            const started = Date.now();
            const rawName = query.get('name') || '';
            const allowAny = query.get('kind') === 'file';
            await fsp.mkdir(TMP_DIR, { recursive: true });
            const temp = path.join(
              TMP_DIR,
              `in-${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}${path.extname(rawName).toLowerCase()}`,
            );
            try {
              let bytes = 0;
              try {
                bytes = await readBodyToFile(req, temp);
              } catch (error) {
                if (error?.statusCode === 413) {
                  await logUpload({ event: 'asset-raw', name: rawName, code: 413, reason: 'too large' });
                  return fail(res, 413, '这个文件超过 2GB，浏览器页面也放不下这么大的视频，请先导出成 1080p 的版本。');
                }
                throw error;
              }
              const out = await saveAssetFromFile(rawName, temp, {
                width: query.get('width'),
                height: query.get('height'),
                allowAny,
              });
              await logUpload({
                event: allowAny ? 'asset-file' : 'asset-raw',
                name: rawName,
                bytes,
                code: out.code,
                ms: Date.now() - started,
                saved: out.name ?? null,
                compressed: out.compressed ?? undefined,
                message: out.code === 200 ? out.message : out.message,
              });
              return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message);
            } finally {
              await fsp.rm(temp, { force: true }).catch(() => {});
            }
          }
          if (route === '/asset-ref' && req.method === 'POST') {
            const out = await replaceAssetRef(await parseJson(req));
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message);
          }
          if (route === '/works/add' && req.method === 'POST') {
            const out = await addWork(await parseJson(req));
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message, out);
          }
          if (route === '/works/move' && req.method === 'POST') {
            const out = await moveWork(await parseJson(req));
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message, out);
          }
          if (route === '/works/remove' && req.method === 'POST') {
            const out = await removeWork(await parseJson(req));
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message, out);
          }
          if (route === '/works/media' && req.method === 'POST') {
            const out = await setWorkMedia(await parseJson(req));
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message, out);
          }
          if (route === '/story-media' && req.method === 'POST') {
            const out = await setStoryMedia(await parseJson(req));
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message, out);
          }
          if (route === '/story-file' && req.method === 'POST') {
            const out = await setStoryFile(await parseJson(req));
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message, out);
          }
          if (route === '/story-pictures' && req.method === 'POST') {
            const out = await setStoryPictures(await parseJson(req));
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message, out);
          }
          if (route === '/works/notes' && req.method === 'POST') {
            const out = await setWorkNotes(await parseJson(req));
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message, out);
          }
          if (route === '/works' && req.method === 'GET') {
            const state = await readWorks();
            if (!state) return fail(res, 500, 'content.ts 里找不到 portfolioWorks 数组。');
            return ok(res, {
              works: state.entries.map((entry) => ({
                id: entryId(entry),
                video: (entry.match(/\bvideo\s*:\s*workAsset\('([^']+)'\)/) ?? [])[1] ?? null,
                image: (entry.match(/\bimage\s*:\s*workAsset\('([^']+)'\)/) ?? [])[1] ?? null,
              })),
            });
          }
          if (route === '/style' && req.method === 'GET') {
            return ok(res, { rules: await readStyleRules() });
          }
          if (route === '/style' && req.method === 'POST') {
            const out = await saveStyleRule(await parseJson(req));
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message);
          }
          if (route === '/revert' && req.method === 'POST') {
            const out = await revertEdit();
            return out.code === 200 ? ok(res, out) : fail(res, out.code, out.message);
          }
          if (route === '/values' && req.method === 'GET') {
            const slots = await scan();
            return ok(res, { values: [...new Set(slots.map((s) => s.value))] });
          }
          if (route === '/slots' && req.method === 'GET') {
            // Every editable string the editor knows about, with enough context
            // to tell duplicates apart (used to audit which ones can be saved).
            const slots = await scan();
            const contentSrc = await fsp.readFile(CONTENT_FILE, 'utf8').catch(() => null);
            return ok(res, {
              slots: slots.map((slot) => ({
                value: slot.value,
                kind: slot.kind,
                file: path.relative(ROOT, slot.file),
                workId: slot.file === CONTENT_FILE && contentSrc ? ownerEntryId(contentSrc, slot.start) : null,
                field: slot.file === CONTENT_FILE && contentSrc ? fieldKey(contentSrc, slot.start) : null,
              })),
            });
          }
          if (route === '/status' && req.method === 'GET') {
            const backups = await fsp
              .readdir(BACKUP_DIR)
              .then((f) => f.length)
              .catch(() => 0);
            return ok(res, { ready: true, backups });
          }
        } catch (error) {
          const raw = error instanceof Error ? error.message : 'unknown error';
          // A blocked cleanup produces a very long host-specific message; the
          // person editing only needs to know what to do about it.
          const message = /trash operation|safe-delete|操作失败/i.test(raw)
            ? '保存被本机拦截：无法删除旧备份。请手动清空 .edit-backups 文件夹后重试。'
            : raw;
          return fail(res, 500, message);
        }
        next();
      });
    },
  };
}

export default editServerPlugin;
