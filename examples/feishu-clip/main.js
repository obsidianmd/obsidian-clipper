const { Plugin, TFile, FileSystemAdapter, Notice, getFrontMatterInfo, parseYaml } = require('obsidian');
const { execFile } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { createInterface } = require('node:readline');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const execute = promisify(execFile);
const FOLDER = 'Feishu Clips';
const hash = text => createHash('sha256').update(text).digest('hex');
const ASSET = /^feishu-(?:board|image)-[0-9]{4,}\.(?:png|jpg|webp|gif|canvas|json)$/;
const MEDIA_LINE = /^ {0,3}!\[(?:\\.|[^\]\\])*\]\(assets\/[^()/\s]+\)[ \t]*$/;
const EDIT = '\\[Edit layout\\]\\(assets/feishu-board-[0-9]{4,}\\.canvas\\)';
const NODES = '\\[Original nodes\\]\\(assets/feishu-board-[0-9]{4,}\\.json\\)';
const SOURCES_LINE = new RegExp('^ {0,3}(?:' + EDIT + '(?: · ' + NODES + ')?|' + NODES + ')[ \\t]*$');

class ClipProblem extends Error {}

function canonicalSource(value) {
  if (typeof value !== 'string' || /[\s\\\p{Cc}\p{Cf}]/u.test(value) ||
      /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(value)) return null;
  const parts = /^https:\/\/([^/?#]+)(\/(?:docx|docs|wiki)\/[A-Za-z0-9]+)\/?(?:[?#].*)?$/.exec(value);
  if (!parts) return null;
  const host = parts[1].toLowerCase();
  if (host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*(?:feishu\.cn|larksuite\.com)$/.test(host)) return null;
  return 'https://' + host + parts[2];
}

function destination(raw) {
  const info = getFrontMatterInfo(raw);
  if (!info.exists) return null;
  const meta = parseYaml(info.frontmatter);
  if (meta?.['feishu-clip'] !== 'full' || ('clip-scope' in meta && meta['clip-scope'] !== 'full')) return null;
  const source = canonicalSource(meta.source);
  if (!source) return null;
  // Change only the marker emitted by the clipper. Preserve other YAML bytes,
  // including the original source URL, title, comments and property ordering.
  const header = raw.slice(0, info.contentStart);
  const marker = /^((?:feishu-clip|"feishu-clip"|'feishu-clip')[ \t]*:[ \t]*)(["']?)full\2([ \t]*(?:#.*)?\r?)$/gm;
  const matches = [...header.matchAll(marker)];
  if (matches.length !== 1) return null;
  const prefix = header.endsWith('\n') ? header : header + '\n';
  return { source, header: status => prefix.replace(marker, '$1$2' + status + '$2$3') };
}

function rewriteMedia(body, files, directory) {
  const linked = new Set();
  let fence = null, comment = false;
  const lines = body.split('\n').map(line => {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (delimiter && delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length && !delimiter[2].trim()) fence = null;
      return line;
    }
    if (comment) { comment = !line.includes('-->'); return line; }
    if (line.trimStart().startsWith('<!--')) { comment = !line.includes('-->'); return line; }
    if (delimiter) { fence = delimiter[1]; return line; }
    const markdown = line.replace(/\r$/, '');
    if (!MEDIA_LINE.test(markdown) && !SOURCES_LINE.test(markdown)) return line;
    return line.replace(/\]\(assets\/([^()/\s]+)\)/g, (original, name) => {
      if (!ASSET.test(name)) return original;
      if (!files.has(name)) throw new ClipProblem('The exporter returned a missing attachment.');
      linked.add(name);
      return '](' + directory + '/' + name + ')';
    });
  });
  if (linked.size !== files.size) throw new ClipProblem('The exporter returned an unlinked attachment.');
  return lines.join('\n');
}

async function inspectOutput(out) {
  const check = async (name, kind) => {
    const stat = await fs.lstat(name);
    if (!stat[kind]()) throw new ClipProblem('Unexpected file in the export.');
  };
  await check(out, 'isDirectory');
  await check(path.join(out, 'note.md'), 'isFile');
  const body = await fs.readFile(path.join(out, 'note.md'), 'utf8');
  if (!body.trim()) throw new ClipProblem('The exporter returned an empty note.');
  const assets = path.join(out, 'assets');
  const files = new Set();
  try { await check(assets, 'isDirectory'); }
  catch (error) { if (error.code === 'ENOENT') return { body, files, assets }; throw error; }
  for (const entry of await fs.readdir(assets, { withFileTypes: true })) {
    if (!ASSET.test(entry.name) || !entry.isFile()) throw new ClipProblem('Unexpected attachment in the export.');
    files.add(entry.name);
  }
  return { body, files, assets };
}

// Stage a whole directory on the vault's own volume, including when the OS
// temp directory is on another drive. Existing user files are never replaced.
async function publishAssets(parent, dir, exportData, assertCurrent) {
  if (!exportData.files.size) return;
  if (!(await fs.lstat(parent)).isDirectory()) throw new ClipProblem('The clip folder must be a local directory.');
  const target = path.join(parent, dir);
  const stage = await fs.mkdtemp(path.join(parent, '.feishu-clip-'));
  try {
    for (const name of exportData.files) await fs.copyFile(path.join(exportData.assets, name), path.join(stage, name));
    assertCurrent();
    // mkdir is an exclusive claim to the name. An existing directory might
    // belong to a user, so only compare it. Never rename over an empty folder.
    // Use a hard link per asset for exclusive, atomic publication from staging.
    try { await fs.mkdir(target); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    if (!(await fs.lstat(target)).isDirectory()) throw new ClipProblem('The attachment path is already in use.');
    for (const name of exportData.files) {
      assertCurrent();
      const link = path.join(target, name), fresh = path.join(stage, name);
      try { await fs.link(fresh, link); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (!(await fs.lstat(link)).isFile() || !(await fs.readFile(link)).equals(await fs.readFile(fresh))) {
          throw new ClipProblem('An existing attachment has different content. Your attachment was preserved.');
        }
      }
    }
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}

module.exports = class FeishuClip extends Plugin {
  onload() {
    const { vault, metadataCache, workspace } = this.app;
    if (!(vault.adapter instanceof FileSystemAdapter)) return;
    this.root = vault.adapter.getBasePath();
    const install = this.manifest.dir || path.posix.join(vault.configDir, 'plugins', this.manifest.id);
    this.pluginDir = path.join(this.root, install);
    this.recovery = path.join(this.pluginDir, 'recovery');
    this.running = new Map();
    this.timers = new Map();
    this.paused = new WeakSet();
    this.enabled = true;

    const queue = file => {
      if (!this.eligible(file) || this.running.has(file) || this.paused.has(file)) return;
      clearTimeout(this.timers.get(file));
      this.timers.set(file, setTimeout(() => {
        this.timers.delete(file);
        void this.processClip(file);
      }, 300));
    };
    this.registerEvent(vault.on('create', queue));
    this.registerEvent(vault.on('modify', queue));
    this.registerEvent(metadataCache.on('changed', queue));
    this.registerEvent(metadataCache.on('resolved', () => {
      // Only flush files observed by this plugin. Avoid scanning a vault or
      // waking failed jobs every time Obsidian resolves unrelated metadata.
      for (const [file, timer] of this.timers) {
        clearTimeout(timer);
        this.timers.delete(file);
        void this.processClip(file);
      }
    }));
    this.registerEvent(vault.on('delete', file => this.cancel(file)));
    this.registerEvent(vault.on('rename', file => {
      const interrupted = this.running.has(file);
      this.cancel(file);
      if (!interrupted) queue(file);
    }));
    this.addCommand({
      id: 'retry-current', name: 'Retry import of current clip',
      checkCallback: checking => {
        const file = workspace.getActiveFile();
        if (!this.eligible(file)) return false;
        if (!checking) void this.processClip(file, true);
        return true;
      },
    });
  }

  eligible(file) {
    return this.enabled && file instanceof TFile && file.extension === 'md' && path.posix.dirname(file.path) === FOLDER;
  }

  cancel(file) {
    clearTimeout(this.timers.get(file));
    this.timers.delete(file);
    const operation = this.running.get(file);
    if (operation) { this.paused.add(file); operation.abort(); }
  }

  async exportDocument(source, output, signal, showPreview) {
    // Windows requires a working python3.exe on Obsidian's PATH.
    const previewPath = path.join(path.dirname(output), 'preview.md');
    const run = execute('python3', [path.join(this.pluginDir, 'exporter.py'), source, output, '--preview', previewPath], {
      signal, shell: false, windowsHide: true, timeout: 300000, maxBuffer: 1024 * 1024,
    });
    const lines = createInterface({ input: run.child.stdout, crlfDelay: Infinity });
    let previewTask, previewError;
    lines.on('line', line => {
      if (line === 'FEISHU_CLIP_PREVIEW_READY' && !previewTask) {
        previewTask = showPreview().catch(error => { previewError = error; });
      }
    });
    try {
      const { stderr } = await run;
      return /A whiteboard preview was saved without editable nodes|Some board geometry could not be projected/.test(stderr);
    } finally {
      lines.close();
      await previewTask;
      if (previewError) throw previewError;
    }
  }

  // Each in-note preview has a private original Markdown backup. Its filename
  // authenticates the exact preview bytes before any crash recovery or retry.
  backupPath(id, preview) {
    return path.join(this.recovery, id + '-' + hash(preview) + '.md');
  }

  async recoverForRetry(file, current, assertCurrent) {
    const info = getFrontMatterInfo(current);
    if (!info.exists || parseYaml(info.frontmatter)?.['feishu-clip'] !== 'preview') return current;
    const id = /^<!-- feishu-clip-preview: ([a-f0-9-]{36}) -->\r?\n/.exec(current.slice(info.contentStart))?.[1];
    if (!id) return current;
    const backup = this.backupPath(id, current);
    let original;
    try {
      if (!(await fs.lstat(backup)).isFile()) throw new Error();
      original = await fs.readFile(backup, 'utf8');
    } catch {
      throw new ClipProblem('This preview was edited or its local backup is missing. Check the plugin’s recovery folder.');
    }
    if (!destination(original)) throw new ClipProblem('The saved backup is not an opted-in browser clip.');
    await this.replaceIfUnchanged(file, current, original, assertCurrent);
    await fs.unlink(backup);
    return original;
  }

  assertUnedited(file, expected, diskText) {
    if (diskText !== expected) throw new ClipProblem('The note changed during import. Your text was preserved.');
    // CodeMirror normalizes line endings and can hold keystrokes that have not
    // yet reached the vault. Do not replace such a buffer through Vault.process.
    const leaves = this.app.workspace.getLeavesOfType?.('markdown') || [];
    for (const { view } of leaves) {
      if (view.file === file && view.getMode?.() === 'source' &&
          view.editor.getValue() !== expected.replace(/\r\n/g, '\n')) {
        throw new ClipProblem('There are unsaved edits in the open note. Your text was preserved.');
      }
    }
  }

  replaceIfUnchanged(file, expected, next, assertCurrent) {
    return this.app.vault.process(file, current => {
      assertCurrent();
      this.assertUnedited(file, expected, current);
      return next;
    });
  }

  async processClip(file, retry = false) {
    if (!this.eligible(file) || this.running.has(file) || (!retry && this.paused.has(file))) return;
    this.paused.delete(file);
    const vault = this.app.vault;
    const originalPath = file.path;
    const operation = new AbortController();
    this.running.set(file, operation);
    const assertCurrent = () => {
      if (!this.enabled || operation.signal.aborted || file.path !== originalPath ||
          vault.getAbstractFileByPath(originalPath) !== file) throw new ClipProblem('The clip was moved or cancelled.');
    };
    let temp, original, expected, backup;
    let committed = false;
    try {
      original = await vault.read(file);
      if (retry) original = await this.recoverForRetry(file, original, assertCurrent);
      const clip = destination(original);
      if (!clip) return;
      expected = original;
      assertCurrent();
      temp = await fs.mkdtemp(path.join(os.tmpdir(), 'feishu-clip-'));
      const out = path.join(temp, 'export');
      const showPreview = async () => {
        assertCurrent();
        const earlyFile = path.join(temp, 'preview.md');
        if (!(await fs.lstat(earlyFile)).isFile()) throw new ClipProblem('Unexpected preview output.');
        const early = await fs.readFile(earlyFile, 'utf8');
        if (!early.trim()) throw new ClipProblem('The exporter returned an empty preview.');
        const id = randomUUID();
        const snapshot = clip.header('preview') + '<!-- feishu-clip-preview: ' + id + ' -->\n' + early;
        await fs.mkdir(this.recovery, { recursive: true, mode: 0o700 });
        const newBackup = this.backupPath(id, snapshot);
        await fs.writeFile(newBackup, original, { flag: 'wx', mode: 0o600 });
        backup = newBackup;
        await this.replaceIfUnchanged(file, original, snapshot, assertCurrent);
        expected = snapshot;
      };
      const partialBoard = await this.exportDocument(clip.source, out, operation.signal, showPreview);
      assertCurrent();
      const data = await inspectOutput(out);
      const directory = 'feishu-assets-' + hash(originalPath + '\0' + clip.source).slice(0, 24);
      const body = rewriteMedia(data.body, data.files, directory);
      this.assertUnedited(file, expected, await vault.read(file));
      await publishAssets(path.join(this.root, FOLDER), directory, data, assertCurrent);
      await this.replaceIfUnchanged(file, expected, clip.header('complete') + body, assertCurrent);
      committed = true;
      new Notice(partialBoard ? 'Feishu clip imported. Some editable whiteboard details were unavailable.' : 'Feishu clip and attachments imported.');
    } catch (error) {
      this.paused.add(file);
      // Roll back only our own preview, including when the user renamed the
      // same TFile. A changed or deleted note is never recreated or overwritten.
      if (backup && expected !== original && vault.getAbstractFileByPath(file.path) === file) {
        try {
          await this.replaceIfUnchanged(file, expected, original, () => {
            if (vault.getAbstractFileByPath(file.path) !== file) throw new ClipProblem('The note was moved.');
          });
          expected = original;
        } catch { /* A private .md backup remains available if the user edited the preview. */ }
      }
      if (this.enabled && !operation.signal.aborted) {
        const message = error instanceof ClipProblem ? error.message :
          error.code === 'ENOENT' ? 'Check that python3, exporter.py and the local Feishu CLI are installed.' :
          'The local export could not finish. Check CLI access and the attachment folder.';
        const next = backup && expected !== original ? ' The browser original is in the plugin’s recovery folder.' :
          ' Use “Retry import of current clip” to try again.';
        new Notice(message + next, 12000);
      }
    } finally {
      this.running.delete(file);
      if (backup && (committed || expected === original)) await fs.unlink(backup).catch(() => {});
      if (temp) await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  }

  onunload() {
    this.enabled = false;
    for (const timer of this.timers?.values() || []) clearTimeout(timer);
    this.timers?.clear();
    for (const operation of this.running?.values() || []) operation.abort();
  }
};
