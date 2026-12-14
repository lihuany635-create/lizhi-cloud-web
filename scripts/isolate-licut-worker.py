"""Render a selected media job in private Linux mount and network namespaces."""
import json, os, shutil, subprocess, sys, tempfile
from pathlib import Path

def fail(text): raise ValueError(text)

def existing(path):
    path=Path(path).resolve(strict=True)
    if not path.is_file(): fail("Expected a regular job file")
    return path

def required_project(media_project):
    outer=json.loads(media_project.read_text(encoding="utf8")); p=outer.get("project") if outer.get("app")=="licut" else outer
    if not isinstance(p,dict) or not p.get("clips"): fail("No timeline to render")
    return {x["mediaId"] for key in ("clips","overlays","music") for x in p.get(key,[])}

def main(config_path, cloud_chromium, output):
    config=existing(config_path)
    job=json.loads(config.read_text(encoding="utf8")); dest=Path(output).resolve(strict=True)
    if not dest.is_dir() or any(dest.iterdir()): fail("Output folder must be empty")
    os.chmod(dest,0o700)
    chrome=existing(cloud_chromium)
    renderer=existing(Path(__file__).with_name("render-licut-isolated.mjs"))
    root=config.parent
    def selected(p):
        if not isinstance(p,str) or not p:fail("Invalid source path")
        result=existing(root/p)
        if not result.is_relative_to(root):fail("Use staged files only")
        return result
    project=selected(job["project"])
    assets=job["media"]
    if type(assets) is not dict or set(assets)!=required_project(project) or len(assets)>24:fail("Provide exactly the selected media referenced by the timeline")
    mounts=[(selected(job["bundle"]),"/job/bundle.html"),(selected(job["runtime"]),"/job/react.js"),(project,"/job/project.json")]
    clean={"bundle":"bundle.html","runtime":"react.js","project":"project.json","media":{},"output":"out/export.mp4","preview":"out/preview.png","fps":job.get("fps",30),"long_side":job.get("long_side",1080),"preview_time":job.get("preview_time",0)}
    total=0
    for i,(k,p) in enumerate(assets.items()):
        obj=selected(p)
        size=obj.stat().st_size
        if size<=0 or size>600*1024**2:fail("Source size is outside limits")
        total+=size
        if total>1200*1024**2:fail("Combined source is too large")
        ext=obj.suffix.lower()
        if ext not in (".mp4",".mov",".webm",".png",".jpg",".jpeg",".webp",".wav",".mp3",".m4a",".ogg"):fail("Unsupported media type")
        name=f"source-{i}{ext}"
        clean["media"][k]=name
        mounts.append((obj,"/job/"+name))
    # Only programs, system libs/fonts and the exact selected job files are visible.
    node=existing(shutil.which("node") or fail("Node not installed"))
    cmd=["unshare","--user","--map-current-user","--net","bwrap","--unshare-pid","--unshare-uts","--unshare-ipc",
         "--die-with-parent","--new-session","--clearenv","--setenv","PATH","/usr/bin:/bin",
         "--setenv","HOME","/tmp","--setenv","CHROME_BIN","/runtime/chromium","--setenv","LANG","C.UTF-8",
         "--ro-bind","/usr","/usr","--symlink","usr/bin","/bin","--symlink","usr/lib","/lib","--symlink","usr/lib64","/lib64",
         "--proc","/proc","--dev","/dev","--tmpfs","/tmp","--dir","/job","--dir","/runtime",
         "--ro-bind",str(node),"/runtime/node","--ro-bind",str(chrome),"/runtime/chromium",
         "--ro-bind",str(renderer),"/runtime/render.mjs"]
    for sysfile in ("/etc/ld.so.cache","/etc/fonts","/etc/localtime","/etc/alternatives"):
        if Path(sysfile).exists():cmd+=["--ro-bind",sysfile,sysfile]
    for companion in ("libEGL.so","libGLESv2.so","libvk_swiftshader.so","libvulkan.so.1","vk_swiftshader_icd.json"):
        lib=chrome.with_name(companion)
        if lib.is_file():cmd+=["--ro-bind",str(lib.resolve()),"/runtime/"+companion]
    with tempfile.TemporaryDirectory(prefix="licut-manifest-") as tmp:
        cfg=Path(tmp)/"job.json"
        cfg.write_text(json.dumps(clean),encoding="utf8")
        for source,target in mounts+[(cfg,"/job/job.json")]:cmd+=["--ro-bind",str(source),target]
        cmd+=["--bind",str(dest),"/job/out","--chdir","/job","/runtime/node","/runtime/render.mjs","/job/job.json"]
        receipt=subprocess.run(cmd,check=True,capture_output=True,text=True,timeout=260)
    output_files={p.name for p in dest.iterdir()}
    if output_files!={"export.mp4","preview.png"}:fail("Renderer did not produce the expected private outputs")
    out=json.loads(receipt.stdout.strip().splitlines()[-1])
    if out.get("saved") is not True:fail("Renderer did not confirm the save")
    print(json.dumps({**out,"network_namespace":"isolated","selected_mounts":len(mounts),"output":"export.mp4","preview":"preview.png"}))
if __name__=="__main__":
    try: main(*sys.argv[1:4])
    except subprocess.CalledProcessError as e:
        print((e.stderr or "Isolated worker failed")[-2500:],file=sys.stderr)
        sys.exit(1)
    except Exception as e:
        print(str(e),file=sys.stderr)
        sys.exit(1)
