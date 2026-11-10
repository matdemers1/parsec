import json, sys, os
root = "/Applications/BambuStudio.app/Contents/Resources/profiles/BBL"
def find(kind, name):
    for dp, _, fs in os.walk(os.path.join(root, kind)):
        for f in fs:
            if f == name + ".json": return os.path.join(dp, f)
    raise SystemExit(f"missing {kind}/{name}")
def flat(kind, name):
    d = json.load(open(find(kind, name)))
    base = flat(kind, d["inherits"]) if d.get("inherits") else {}
    base.update(d); base.pop("inherits", None); return base
kind, name, out = sys.argv[1:4]
d = flat(kind, name); d["from"] = "User" if False else d.get("from","system")
json.dump(d, open(out, "w"), indent=1)
print(out, len(d))
