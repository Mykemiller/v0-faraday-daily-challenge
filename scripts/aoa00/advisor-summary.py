# Summarize a Supabase get_advisors dump: counts per (level, lint) + findings naming agent_ objects.
import json, sys
d = json.load(open(sys.argv[1]))["result"]["lints"]
out = {"by": {}, "agent_findings": []}
for l in d:
    out["by"][f'{l["level"]}:{l["name"]}'] = l.get("count", len(l.get("findings", [])))
    for f in l.get("findings", []):
        n = (f.get("metadata") or {}).get("name", "") or ""
        if n.startswith("agent_") or n.startswith("v_agent_") or n.startswith("academy_agent"):
            out["agent_findings"].append(f'{l["level"]}:{l["name"]}:{n}')
out["total"] = sum(out["by"].values())
json.dump(out, open(sys.argv[2], "w"), indent=1, sort_keys=True)
print(out["total"], out["agent_findings"])
