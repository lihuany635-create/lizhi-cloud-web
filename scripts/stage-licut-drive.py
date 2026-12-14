import hashlib, json, os, sys, urllib.parse, urllib.request
from pathlib import Path
def check(u):
 p=urllib.parse.urlsplit(u)
 if p.scheme!="https" or p.username or p.password or p.port not in (None,443) or not p.hostname or not p.hostname.endswith(".oaiusercontent.com"):
  raise ValueError("Source must be the authenticated Drive connector file reference.")
class Redirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,req,fp,code,msg,headers,newurl):
  check(newurl)
  return super().redirect_request(req,fp,code,msg,headers,newurl)
def run(inp,target):
 url=inp["url"]; check(url)
 size=inp["size"]
 if type(size) is not int or size<=0 or size>600*1024**2:raise ValueError("Unsupported file size")
 expected=inp.get("sha") or inp.get("md5")
 if not isinstance(expected,str) or len(expected) not in (32,64) or any(c not in "0123456789abcdefABCDEF" for c in expected):
  raise ValueError("Missing provider checksum for the source")
 h=hashlib.new("sha256" if len(expected)==64 else "md5")
 req=urllib.request.Request(url,headers={"Accept-Encoding":"identity"})
 n=0
 target=Path(target)
 flags=os.O_WRONLY|os.O_CREAT|os.O_EXCL
 created=False
 try:
  with urllib.request.build_opener(Redirect()).open(req,timeout=60) as src:
   head=src.headers.get("Content-Length")
   if head and int(head)!=size:raise ValueError("Response length does not match Drive metadata")
   with os.fdopen(os.open(target,flags,0o600),"wb") as out:
    created=True
    while block:=src.read(1024*1024):
     n+=len(block)
     if n>size:raise ValueError("Response is larger than the verified Drive source")
     h.update(block)
     out.write(block)
  if n!=size or h.hexdigest()!=expected.lower():raise ValueError("Drive source verification failed")
 except:
  if created:target.unlink(missing_ok=True)
  raise
 print(json.dumps({"bytes":n,"provider_checksum_verified":True}))
if __name__=="__main__":
 try:run(json.load(sys.stdin),sys.argv[1])
 except Exception as e:
  print("Drive materialization failed:",type(e).__name__,getattr(e,"code",""),file=sys.stderr)
  sys.exit(1)
