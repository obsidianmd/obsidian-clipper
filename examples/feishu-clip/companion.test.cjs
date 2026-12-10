const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const Module = require("node:module");

const url = "https://team.feishu.cn/wiki/Doc123?from=share#part";
const original = (source = url, marker = "full", extra = "") =>
  `---\ntitle: "Local title"\nsource: "${source}"\nfeishu-clip: "${marker}" # my comment\n${extra}---\nBrowser excerpt.\n`;
const image = "feishu-board-0001.jpg", canvas = "feishu-board-0001.canvas", nodes = "feishu-board-0001.json";
const exported = `# Official title\n\n![A board](assets/${image})\n\n[Edit layout](assets/${canvas}) · [Original nodes](assets/${nodes})\n\n[Local reference](assets/logo.png)\n\n\`\`\`md\n![Literal](assets/${image})\n\`\`\`\n`;
class TFile { constructor(name) { this.path=name; } get extension(){return path.extname(this.path).slice(1);} }
class FileSystemAdapter {constructor(root){this.root=root;}getBasePath(){return this.root;}}
const notices = [];
class Notice {constructor(text){notices.push(String(text));}}
class Plugin { registerEvent(){} addCommand(c){this.command=c;} }
const obsidian = {TFile, FileSystemAdapter, Notice, Plugin,
  getFrontMatterInfo(raw){const m=/^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/m.exec(raw);return m&&m.index===0?{exists:true,frontmatter:m[1],contentStart:m[0].length}:{exists:false};},
  parseYaml(s){return Object.fromEntries(s.trim().split(/\r?\n/).map(line=>{const sep=line.indexOf(":");const v=line.slice(sep+1).trim().replace(/\s+#.*$/,"");return [line.slice(0,sep).replace(/^"(.*)"$/,'$1'),v.replace(/^"(.*)"$/,'$1')];}));}
};
async function create(t, initial=original()) {
 const main=path.resolve(__dirname,"main.js"), mod=new Module(main,module);
 mod.require=id=>id==="obsidian"?obsidian:require(id);mod._compile(await fs.readFile(main,"utf8"),main);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"feishu-companion-test-"));
 const folder=path.join(root,"Feishu Clips");await fs.mkdir(folder);
 const file=new TFile("Feishu Clips/Example.md");const indexed=new Map([[file.path,file]]);
 await fs.writeFile(path.join(root,file.path),initial);
 const vault=Object.assign(new EventEmitter(),{adapter:new FileSystemAdapter(root), configDir:".obsidian",getAbstractFileByPath:p=>indexed.get(p),
   read:f=>fs.readFile(path.join(root,f.path),"utf8"),
   async process(f,fn){const addr=path.join(root,f.path);const before=await fs.readFile(addr,"utf8");const after=fn(before);assert.equal(typeof after,"string");await fs.writeFile(addr,after);this.emit("fixture-save",after);}
 });
 const plugin=new mod.exports();plugin.app={vault,metadataCache:new EventEmitter(),workspace:{getActiveFile:()=>file,onLayoutReady:cb=>cb()}};
 plugin.manifest={id:"feishu-clip"};plugin.onload();
 const calls=[];
 const writeOutput=async(out,body=exported)=>{await fs.mkdir(out);await fs.mkdir(path.join(out,"assets"));await fs.writeFile(path.join(out,"note.md"),body);for(const n of [image,canvas,nodes])await fs.writeFile(path.join(out,"assets",n),n);};
 plugin.exportDocument=async(source,out,signal)=>{calls.push({source,out,signal});await writeOutput(out);};
 const read=()=>vault.read(file);const dirs=async()=>(await fs.readdir(folder,{withFileTypes:true})).filter(x=>x.isDirectory()&&!x.name.startsWith(".")).map(x=>x.name);
 t.after(async()=>{plugin.onunload();await fs.rm(root,{recursive:true,force:true});});
 return {root,folder,indexed,plugin,file,vault,calls,writeOutput,read,dirs};
}
test("full marker exports the canonical URL, preserves frontmatter, and links all companions before replacing the note", async t=>{
 const x=await create(t);await x.plugin.processClip(x.file);
 assert.deepEqual(x.calls.map(c=>c.source),["https://team.feishu.cn/wiki/Doc123"]);
 const note=await x.read();const [dir]=await x.dirs();
 assert.ok(note.startsWith(original().replace('"full"','"complete"').split("Browser excerpt.")[0]));assert.match(note,/# Official title/);
 for(const name of [image,canvas,nodes]){assert.ok(note.includes(']('+dir+'/'+name+')'));assert.equal(await fs.readFile(path.join(x.folder,dir,name),"utf8"),name);}
 assert.ok(note.includes("[Local reference](assets/logo.png)"));assert.ok(note.includes("![Literal](assets/"+image+")"));
 await x.plugin.processClip(x.file);assert.equal(x.calls.length,1);
});
test("selection, highlights, unknown scope, non-opt-in folders and untrusted URL forms are skipped",async t=>{
 const x=await create(t);
 const inputs=[original(url,"selection"),original(url,"highlights"),original(url,"full","clip-scope: selection\n"),original(url,"full","clip-scope: unknown\n"),
 ...["https://team.feishu.cn.evil.example/docx/Doc123","https://user@team.feishu.cn/wiki/Doc123","https://team.feishu.cn:443/wiki/Doc123","http://team.feishu.cn/wiki/Doc123","https://team.feishu.cn/wiki/../wiki/Doc123","https://team.feishu.cn/wiki/%2FDoc123","https://team.feishu.cn/docs/Doc123?x=%0d","https://team.feishu.cn/wiki/Doc123\u202e","https://-bad.feishu.cn/wiki/Doc123"].map(s=>original(s))];
 for(const input of inputs){await fs.writeFile(path.join(x.root,x.file.path),input);await x.plugin.processClip(x.file);assert.equal(await x.read(),input);}
 x.file.path="Other/Example.md";await x.plugin.processClip(x.file);assert.equal(x.calls.length,0);assert.deepEqual(await x.dirs(),[]);
});
test("a failed export preserves the clip, suppresses automatic repeat events, and allows explicit retry",async t=>{
 const x=await create(t);let tries=0;const ok=x.plugin.exportDocument;
 x.plugin.exportDocument=async()=>{tries++;throw new Error("failure");};
 await x.plugin.processClip(x.file);await x.plugin.processClip(x.file);assert.equal(tries,1);assert.equal(await x.read(),original());
 x.plugin.exportDocument=ok;await x.plugin.processClip(x.file,true);assert.match(await x.read(),/feishu-clip: "complete"/);
});
test("overlapping arrivals share one export; user edits during export stay untouched even after metadata events",async t=>{
 const x=await create(t);let start,release,n=0;const begun=new Promise(r=>start=r),hold=new Promise(r=>release=r);
 x.plugin.exportDocument=async(_,out)=>{n++;start();await hold;await x.writeOutput(out);};
 const run=x.plugin.processClip(x.file);await begun;await x.plugin.processClip(x.file);const mine=original()+"my edits";
 await fs.writeFile(path.join(x.root,x.file.path),mine);x.vault.emit("modify",x.file);release();await run;await x.plugin.processClip(x.file);
 assert.equal(n,1);assert.equal(await x.read(),mine);assert.deepEqual(await x.dirs(),[]);
});
test("renaming or unloading cancels in-flight work without replacing the destination",async t=>{
 for(const action of ["rename","unload"]){
 const x=await create(t);let start,release,signal;const begun=new Promise(r=>start=r),hold=new Promise(r=>release=r);
 x.plugin.exportDocument=async(_,out,s)=>{signal=s;start();await hold;await x.writeOutput(out);};
 const run=x.plugin.processClip(x.file);await begun;if(action==="rename"){const old=x.file.path;x.file.path="Feishu Clips/Renamed.md";await fs.rename(path.join(x.root,old),path.join(x.root,x.file.path));x.indexed.delete(old);x.indexed.set(x.file.path,x.file);x.vault.emit("rename",x.file,old);}else{x.plugin.onunload();}
 release();await run;assert.ok(signal.aborted);assert.equal(await x.read(),original());assert.deepEqual(await x.dirs(),[]);
 }});
test("a user-edited attachment is never overwritten on replay and duplicate export cannot create a second directory",async t=>{
 const x=await create(t);await x.plugin.processClip(x.file);const [d]=await x.dirs();const manually=path.join(x.folder,d,canvas);
 await fs.writeFile(manually,"user layout");await fs.writeFile(path.join(x.root,x.file.path),original());await x.plugin.processClip(x.file,true);
 assert.equal(await fs.readFile(manually,"utf8"),"user layout");assert.equal(await x.read(),original());assert.deepEqual(await x.dirs(),[d]);
});
test("untrusted or incomplete exporter files leave the original note intact",async t=>{
 for(const kind of ["missing","symlink","unexpected"]){
 const x=await create(t);x.plugin.exportDocument=async(_,out)=>{await x.writeOutput(out);
 if(kind==="missing")await fs.unlink(path.join(out,'assets',image));if(kind==="unexpected")await fs.writeFile(path.join(out,'assets','surprise.exe'),"x");
 if(kind==="symlink"){await fs.unlink(path.join(out,'assets',image));await fs.symlink(path.join(x.root,x.file.path),path.join(out,'assets',image));}};
 await x.plugin.processClip(x.file);assert.equal(await x.read(),original());assert.deepEqual(await x.dirs(),[]);
 }});
test("quoted template keys, CRLF, HTML comments and code samples survive the handoff",async t=>{
 const raw=original().replace("feishu-clip:",'"feishu-clip":').replaceAll('\n','\r\n');
 const x=await create(t,raw);x.plugin.exportDocument=async(_,out)=>x.writeOutput(out,
   (exported+'\n<!-- example\n![Literal](assets/'+image+')\n-->\n').replaceAll('\n','\r\n'));
 await x.plugin.processClip(x.file);const note=await x.read();assert.match(note,/"feishu-clip": "complete"/);
 assert.ok(note.includes('<!-- example\r\n![Literal](assets/'+image+')\r\n-->'));
});
test("a verified preview becomes readable before attachments, then only that owned preview is finalized",async t=>{
 const x=await create(t);let viewed,finish;const shown=new Promise(r=>viewed=r),hold=new Promise(r=>finish=r);
 x.plugin.exportDocument=async(_,out,signal,onReady)=>{await fs.writeFile(path.join(path.dirname(out),'preview.md'),'# Entire article\n\nFinal section.\nImage pending.');
   await onReady();viewed();await hold;await x.writeOutput(out);};
 const job=x.plugin.processClip(x.file);await Promise.race([shown,job]);const early=await x.read();
 assert.match(early,/Final section/);assert.doesNotMatch(early,/feishu-clip: "complete"/);assert.deepEqual(await x.dirs(),[]);
 finish();await job;assert.match(await x.read(),/feishu-clip: "complete"/);assert.doesNotMatch(await x.read(),/Image pending/);
});
test("export failure and plugin unload restore the byte-identical incoming note; a user's preview edit survives",async t=>{
 for(const how of ["failure","unload","edit"]){
  const x=await create(t);let observed,go;const shown=new Promise(r=>observed=r),wait=new Promise(r=>go=r);
  x.plugin.exportDocument=async(_,out,signal,onReady)=>{await fs.writeFile(path.join(path.dirname(out),"preview.md"),"Entire document");await onReady();observed();await wait;throw new Error("export stopped");};
  const job=x.plugin.processClip(x.file);await Promise.race([shown,job]);const preview=await x.read();assert.match(preview,/Entire document/);
  const user=preview+"\nMy edit";if(how==="edit")await fs.writeFile(path.join(x.root,x.file.path),user);if(how==="unload")x.plugin.onunload();go();await job;
  assert.equal(await x.read(),how==="edit"?user:original());
 }
});
test("manual retry of an interrupted owned preview uses its original receipt; forged or edited previews cannot be rolled back",async t=>{
 const x=await create(t);let saved;
 x.plugin.exportDocument=async(_,out,signal,onReady)=>{await fs.writeFile(path.join(path.dirname(out),"preview.md"),"Full official preview");
 await onReady();const state=await x.read();const files=await fs.readdir(path.join(x.root,".obsidian/plugins/feishu-clip/recovery"));
 saved={state,files:new Map(await Promise.all(files.map(async f=>[f,await fs.readFile(path.join(x.root,".obsidian/plugins/feishu-clip/recovery",f))])))};throw Error("simulate interruption");};
 await x.plugin.processClip(x.file);assert.ok(saved);const dir=path.join(x.root,".obsidian/plugins/feishu-clip/recovery");
 for(const [f,b] of saved.files)await fs.writeFile(path.join(dir,f),b);
 x.plugin.exportDocument=async(_,out)=>x.writeOutput(out);const intake=path.join(x.root,x.file.path);
 await fs.writeFile(intake,saved.state+"user changes");await x.plugin.processClip(x.file,true);assert.equal(await x.read(),saved.state+"user changes");
 await fs.writeFile(intake,saved.state);await x.plugin.processClip(x.file,true);assert.match(await x.read(),/feishu-clip: "complete"/);
});
test("unsaved text in an open Obsidian editor prevents replacement even when disk still matches",async t=>{
 const x=await create(t);x.plugin.app.workspace.getLeavesOfType=()=>[{view:{file:x.file,getMode:()=>"source",editor:{getValue:()=>original()+"unsaved typing"}}}];
 await x.plugin.processClip(x.file);assert.equal(await x.read(),original());assert.deepEqual(await x.dirs(),[]);
});
test("create/change/resolved run one real Python subprocess; a split READY line publishes text before media finish", {timeout:8000}, async t=>{
 const x=await create(t);delete x.plugin.exportDocument;
 const install=path.join(x.root,'.obsidian','plugins','feishu-clip');await fs.mkdir(install,{recursive:true});
 await fs.writeFile(path.join(install,'exporter.py'),`import pathlib, sys, time
from pathlib import Path
url, out, flag, preview = sys.argv[1:]
assert url == "https://team.feishu.cn/wiki/Doc123" and flag == "--preview"
out = Path(out)
assert not out.exists()
Path(preview).write_text("First section. The last section.", encoding="utf8")
print("FEISHU_CLIP_", end="", flush=True)
time.sleep(0.06)
print("PREVIEW_READY", flush=True)
go = Path(__file__).parent / "go"
limit = time.monotonic() + 5
while not go.exists():
    if time.monotonic() > limit: sys.exit(3)
    time.sleep(0.01)
out.mkdir()
(out / "assets").mkdir()
(out / "note.md").write_text("Final whole article.", encoding="utf8")
print("A whiteboard preview was saved without editable nodes.", file=sys.stderr)
`);
 const nextSave=()=>new Promise(resolve=>x.vault.once('fixture-save',resolve));
 const early=nextSave();x.vault.emit("create",x.file);x.vault.emit("modify",x.file);x.plugin.app.metadataCache.emit("resolved");
 assert.match(await early,/The last section/);
 const done=nextSave();await fs.writeFile(path.join(install,'go'),'');assert.match(await done,/Final whole article/);
 await new Promise(resolve=>setImmediate(resolve));assert.ok(notices.some(m=>m.includes("editable whiteboard details")));
});
