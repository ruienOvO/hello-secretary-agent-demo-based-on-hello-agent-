import os
import re
from pathlib import Path
from tempfile import NamedTemporaryFile
from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[1]
def setting(name, default=""):
    return os.environ.get(name) or dotenv_values(ROOT / ".env", encoding="utf-8-sig").get(name) or default

def key_file():
    config=os.environ.get("HELLOSECRETARY_CONFIG_DIR")
    if config: return Path(config)/"openai.key"
    home=os.environ.get("LOCALAPPDATA") if os.name=="nt" else os.environ.get("XDG_CONFIG_HOME")
    return (Path(home) if home else Path.home()/".config")/"HelloSecretary"/"openai.key"

def _user_protect(data, *, encrypt):
    if os.name!="nt": return data
    import ctypes
    from ctypes import wintypes
    class Blob(ctypes.Structure):
        _fields_=[("size",wintypes.DWORD),("data",ctypes.c_void_p)]
    buf=ctypes.create_string_buffer(data)
    source=Blob(len(data),ctypes.cast(buf,ctypes.c_void_p))
    result=Blob()
    crypt=ctypes.WinDLL("crypt32",use_last_error=True)
    transform=crypt.CryptProtectData if encrypt else crypt.CryptUnprotectData
    # DPAPI current-user scope, no interactive UI.
    if not transform(ctypes.byref(source),None,None,None,None,1,ctypes.byref(result)):
        raise OSError("Windows 无法读取或保存此用户的密钥，请在设置中重新配置")
    try: return ctypes.string_at(result.data,result.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(result.data))

def save_key(value):
    path=key_file()
    if value is None:
        path.unlink(missing_ok=True)
        return
    value=value.strip()
    if len(value)<16 or any(c.isspace() for c in value):
        raise ValueError("请填写完整的 API Key，不要包含空格或换行。")
    raw=_user_protect(value.encode(),encrypt=True)
    path.parent.mkdir(parents=True,exist_ok=True)
    with NamedTemporaryFile(dir=path.parent,delete=False) as file:
        file.write(raw)
    try: os.replace(file.name,path)
    finally: Path(file.name).unlink(missing_ok=True)

def _key_source():
    path=key_file()
    if path.is_file(): return "saved",path
    value=os.environ.get("HELLOSECRETARY_OPENAI_API_KEY")
    if value: return "environment",value
    value=dotenv_values(ROOT/".env",encoding="utf-8-sig").get("HELLOSECRETARY_OPENAI_API_KEY")
    if value: return "project",value
    if setting("HELLOSECRETARY_USE_CHAPTER7")=="1":
        value=dotenv_values(ROOT.parents[1]/"chapter7/.env",encoding="utf-8-sig").get("OPENAI_API_KEY")
        if value: return "chapter7",value
    return "none",""

def key():
    source,value=_key_source()
    if source=="saved":
        try: return _user_protect(value.read_bytes(),encrypt=False).decode()
        except (OSError,UnicodeError): return ""
    return value

def key_status():
    source,_=_key_source()
    return {"configured":bool(key()) if source=="saved" else source!="none","source":source,"has_saved":source=="saved"}

_API_CREDENTIAL=re.compile(r"(?<![A-Za-z0-9])(?:sk|rk)-(?:proj-)?[A-Za-z0-9_*-]{12,}")

def hide_secrets(value,secret=None):
    if secret is None: secret=key() or ""
    if isinstance(value,str):
        if secret: value=value.replace(secret,"[已隐藏的密钥]")
        return _API_CREDENTIAL.sub("[已隐藏的密钥]",value)
    if isinstance(value,dict): return {k:hide_secrets(v,secret) for k,v in value.items()}
    if isinstance(value,list): return [hide_secrets(v,secret) for v in value]
    return value

class SafeTextStream:
    def __init__(self):
        self.secret=key() or ""
        self.pending=""

    def feed(self,chunk,final=False):
        text=self.pending+chunk
        if self.secret: text=text.replace(self.secret,"[已隐藏的密钥]")
        cut=len(text)
        if not final:
            candidate=re.search(r"(?:sk-|rk-)[A-Za-z0-9_*-]*$",text)
            if candidate: cut=candidate.start()
            for marker in ("sk-","rk-",self.secret):
                for length in range(min(len(text),len(marker)-1),0,-1):
                    if text.endswith(marker[:length]):
                        cut=min(cut,len(text)-length)
                        break
        self.pending=text[cut:]
        return hide_secrets(text[:cut],self.secret)

def data_dir():
    return Path(setting("HELLOSECRETARY_DATA", str(ROOT / ".local/data"))).resolve()

def model_name():
    return setting("HELLOSECRETARY_MODEL", "gpt-6.1-terra")

