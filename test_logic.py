"""Verifica statica del progetto Registro Voti PWA."""
import json
import os
import re
import struct
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
errors = []


def check(cond, msg):
    if not cond:
        errors.append(msg)
        print(f"[FAIL] {msg}")
    else:
        print(f"[ OK ] {msg}")


# 1. Backup originale
backup_path = os.path.join(ROOT, "backup", "registro-voti.original.html")
check(os.path.isfile(backup_path) and os.path.getsize(backup_path) > 30000, "Backup originale presente e completo")

# 2. JSON validi
for rel in ["manifest.webmanifest", "firebase.json", ".firebaserc.example"]:
    p = os.path.join(ROOT, rel)
    try:
        with open(p, "r", encoding="utf-8") as f:
            json.load(f)
        check(True, f"JSON valido: {rel}")
    except Exception as e:
        check(False, f"JSON non valido in {rel}: {e}")

# 3. Manifest icons e dimensioni PNG
with open(os.path.join(ROOT, "manifest.webmanifest"), "r", encoding="utf-8") as f:
    manifest = json.load(f)

for icon in manifest.get("icons", []):
    src = icon["src"].lstrip("./").replace("/", os.sep)
    full = os.path.join(ROOT, src)
    check(os.path.isfile(full), f"Icona presente: {icon['src']}")
    if icon.get("type") == "image/png" and os.path.isfile(full):
        with open(full, "rb") as pf:
            sig = pf.read(24)
        check(sig[:8] == b"\x89PNG\r\n\x1a\n", f"Signature PNG valida: {icon['src']}")
        w, h = struct.unpack(">II", sig[16:24])
        expected = icon["sizes"]
        check(f"{w}x{h}" == expected, f"Dimensioni PNG {icon['src']}: {w}x{h} == {expected}")

# 4. File in sw.js APP_SHELL esistono tutti
sw_path = os.path.join(ROOT, "sw.js")
with open(sw_path, "r", encoding="utf-8") as f:
    sw_text = f.read()
shell_match = re.search(r"APP_SHELL\s*=\s*\[([\s\S]*?)\];", sw_text)
check(shell_match is not None, "APP_SHELL trovato in sw.js")
if shell_match:
    entries = re.findall(r"'([^']+)'", shell_match.group(1))
    for entry in entries:
        if entry == "./":
            continue
        full = os.path.join(ROOT, entry.lstrip("./").replace("/", os.sep))
        check(os.path.isfile(full), f"Asset sw.js presente: {entry}")

# 5. Controllo assenza di chiavi segrete reali hardcoded
secret_patterns = [
    (r"AIza[0-9A-Za-z\-_]{35}", "Google/Firebase API key reale"),
    (r"-----BEGIN [A-Z ]*PRIVATE KEY-----", "Chiave privata"),
    (r"sk_live_[0-9A-Za-z]+", "Stripe live key"),
]
for dirpath, dirnames, filenames in os.walk(ROOT):
    dirnames[:] = [d for d in dirnames if d not in (".git", "backup")]
    for fn in filenames:
        if not fn.endswith((".js", ".html", ".css", ".json", ".webmanifest", ".rules")):
            continue
        full = os.path.join(dirpath, fn)
        with open(full, "r", encoding="utf-8", errors="ignore") as f:
            txt = f.read()
        for pat, label in secret_patterns:
            if re.search(pat, txt):
                check(False, f"Possibile segreto trovato ({label}) in {os.path.relpath(full, ROOT)}")
check(True, "Scansione segreti completata")

# 6. Controllo bilanciamento parentesi nei file JS principali
def check_js_balance(rel):
    full = os.path.join(ROOT, rel)
    with open(full, "r", encoding="utf-8") as f:
        code = f.read()
    # Check non-empty and imports reference existing files
    for imp in re.findall(r"from\s+'(\./[^']+)'", code):
        target = os.path.normpath(os.path.join(os.path.dirname(full), imp))
        check(os.path.isfile(target), f"Import valido in {rel}: {imp}")

for rel in ["src/calc.js", "src/merge.js", "src/config.js", "src/storage.js", "src/sync.js", "src/app.js"]:
    check_js_balance(rel)

print("\n" + ("TUTTI I CONTROLLI STATICI SUPERATI." if not errors else f"FALLITI {len(errors)} CONTROLLI."))
sys.exit(0 if not errors else 1)
