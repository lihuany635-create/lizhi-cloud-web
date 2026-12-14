"""Read only a single staged media file inside an offline, limited filesystem."""
import json,subprocess,sys
from pathlib import Path
m=Path(sys.argv[1]).resolve(strict=True)
if not m.is_file() or not 1<=m.stat().st_size<=600*1024**2:
    raise SystemExit("Invalid staged input")
cmd=["unshare","--user","--map-current-user","--net","bwrap","--unshare-pid","--unshare-uts","--unshare-ipc",
     "--die-with-parent","--new-session","--clearenv","--setenv","PATH","/usr/bin:/bin","--setenv","HOME","/tmp",
     "--ro-bind","/usr","/usr","--symlink","usr/bin","/bin","--symlink","usr/lib","/lib","--symlink","usr/lib64","/lib64",
     "--proc","/proc","--dev","/dev","--tmpfs","/tmp","--dir","/source","--ro-bind",str(m),"/source/video"]
for p in ("/etc/ld.so.cache","/etc/alternatives"):
    if Path(p).exists():cmd+=["--ro-bind",p,p]
cmd+=["/usr/bin/ffprobe","-nostdin","-v","error","-protocol_whitelist","file,pipe","-show_entries",
      "format=duration,format_name:stream=codec_type,codec_name,width,height,avg_frame_rate:stream_side_data=rotation",
      "-of","json","/source/video"]
# Some ffprobe builds do not expose ffmpeg's -nostdin switch; close stdin directly.
cmd.remove("-nostdin")
r=subprocess.run(cmd,stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=35)
if r.returncode!=0: raise SystemExit("Could not inspect the selected media in the sandbox")
d=json.loads(r.stdout)
streams=d.get("streams",[])
v=next((x for x in streams if x.get("codec_type")=="video"),None)
if v is None: raise SystemExit("Selected source contains no video")
duration=float(d["format"]["duration"])
if not 0<duration<=86400:raise SystemExit("Unsupported video duration")
print(json.dumps({"duration":duration,"format":d["format"]["format_name"],"width":v["width"],"height":v["height"],
                  "codec":v.get("codec_name"),"fps":v.get("avg_frame_rate"),"has_audio":any(x.get("codec_type")=="audio" for x in streams),
                  "rotation":next((x.get("rotation",0) for x in v.get("side_data_list",[]) if "rotation" in x),0),
                  "bytes":m.stat().st_size}))
