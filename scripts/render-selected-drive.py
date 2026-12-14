"""Dot cloud orchestration: exact user-selected Drive sources to isolated render.
Input on stdin only. Do not store the signed connector references in job state.
"""
import contextlib, hashlib, importlib.util, io, json, os, re, shutil, subprocess, sys, tempfile
from pathlib import Path

root=Path(__file__).resolve().parent
def stage_module():
 subspec=importlib.util.spec_from_file_location("stage_licut_drive",root/"stage-licut-drive.py")
 if not (root/"stage-licut-drive.py").exists():subspec=importlib.util.spec_from_file_location("stage_licut_drive",root/"stage-drive.py")
 module=importlib.util.module_from_spec(subspec)
 subspec.loader.exec_module(module)
 return module
def required(path):
 doc=json.loads(path.read_text(encoding="utf8"));p=doc.get("project") if doc.get("app")=="licut" else doc
 if not isinstance(p,dict) or not p.get("clips"):raise ValueError("There are no clips to render")
 return {x["mediaId"] for k in ("clips","overlays","music") for x in p.get(k,[])}
mimes={"video/mp4":".mp4","video/webm":".webm","video/quicktime":".mov","image/png":".png","image/jpeg":".jpg","image/webp":".webp","audio/wav":".wav","audio/x-wav":".wav","audio/mpeg":".mp3","audio/mp4":".m4a","audio/ogg":".ogg"}
fid=lambda s:isinstance(s,str) and re.fullmatch(r"[A-Za-z0-9_-]{10,160}",s) is not None
def prepare(project,payload):
 sel=payload.get("selected_file_ids",[])
 sources=payload.get("sources",[])
 if not isinstance(sel,list) or not all(map(fid,sel)) or len(sel)!=len(set(sel)) or not 1<=len(sel)<=24:raise ValueError("Explicit selected Drive file IDs are required")
 if not isinstance(sources,list) or not 1<=len(sources)<=24:raise ValueError("Every needed timeline item requires one selected Drive reference")
 if not all(isinstance(s,dict) and isinstance(s.get("media_id"),str) and 1<=len(s["media_id"])<=100 for s in sources):raise ValueError("Invalid media IDs")
 ids={s["media_id"] for s in sources}
 if len(ids)!=len(sources) or ids!=required(project):raise ValueError("Sources must exactly match timeline media IDs")
 source_files=set()
 total=0
 for s in sources:
  meta=s["metadata"]
  reference=s["reference"]
  file=meta["file_id"]
  if not fid(file) or file not in sel or file!=reference.get("drive_file_id"):raise ValueError("Missing explicit authorization or metadata/reference mismatch")
  if reference.get("mime_type")!=meta.get("mime_type") or meta.get("mime_type") not in mimes:raise ValueError("Invalid media MIME type")
  if type(meta.get("size")) is not int or not 1<=meta["size"]<=600*1024**2:raise ValueError("One file exceeds the candidate limit")
  total+=meta["size"]
  if total>1200*1024**2:raise ValueError("Combined file size exceeds the candidate limit")
  digest=meta.get("sha256") or meta.get("md5")
  if not isinstance(digest,str) or not re.fullmatch(r"(?:[0-9a-fA-F]{32}|[0-9a-fA-F]{64})",digest):raise ValueError("Missing provider checksum")
  source_files.add(file)
 if source_files!=set(sel):raise ValueError("Unused file selection")
 return sources
def execute(project,bundle,runtime,chrome,output_dir,payload,stage=None):
 project=Path(project).resolve(strict=True)
 output=Path(output_dir).resolve(strict=True)
 if not output.is_dir() or any(output.iterdir()):raise ValueError("Expected a private empty export directory")
 sources=prepare(project,payload)
 settings=payload.get("settings") or {}
 if not isinstance(settings,dict) or set(settings)-{"fps","long_side","preview_time"}:raise ValueError("Invalid render settings")
 # Validate the entire selection before opening a provider reference.
 st=stage_module()
 for s in sources: st.check(s["reference"]["download_url"])
 stage=stage or st.run
 with tempfile.TemporaryDirectory(prefix="licut-drive-selected-") as private:
  private=Path(private)
  shutil.copyfile(bundle,private/"bundle.html")
  shutil.copyfile(runtime,private/"runtime.js")
  shutil.copyfile(project,private/"project.json")
  media={}
  for i,s in enumerate(sources):
   m=s["metadata"]
   name="media-"+str(i)+mimes[m["mime_type"]]
   with contextlib.redirect_stdout(io.StringIO()):
    stage({"url":s["reference"]["download_url"],"size":m["size"],"sha":m.get("sha256"),"md5":m.get("md5")},private/name)
   media[s["media_id"]]=name
  job={"bundle":"bundle.html","runtime":"runtime.js","project":"project.json","media":media,**settings}
  jobpath=private/"job.json"
  jobpath.write_text(json.dumps(job),encoding="utf8")
  result=subprocess.run([sys.executable,str(root/"isolate-licut-worker.py"),str(jobpath),str(chrome),str(output)],text=True,capture_output=True,timeout=270,check=True)
  return {**json.loads(result.stdout), "drive_stage_checksums_verified":stage is st.run,"source_count":len(sources),"originals_written":False}
if __name__=="__main__":
 try:
  print(json.dumps(execute(*sys.argv[1:6],json.load(sys.stdin))))
 except subprocess.CalledProcessError as e:
  print((e.stderr or "Selected Drive render failed")[-2000:],file=sys.stderr)
  sys.exit(1)
 except Exception as e:
  # The exception type is sufficient for transport errors; never print a signed URL.
  print("Selected Drive render failed: "+type(e).__name__ if getattr(e,"url",None) else str(e),file=sys.stderr)
  sys.exit(1)
