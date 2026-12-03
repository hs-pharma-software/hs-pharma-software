"""Reads the DRAP "Distributors List.pdf" into db/supplier-directory.json.

Each row is: Sr. DISTRICT TOWN M/S Name - ( Distributor ) LICENCE ADDRESS
The district and town run together in the PDF, so the district is matched against the known
list of districts (longest first) and the town is whatever sits before the name.

    python scripts/parse-distributors.py "C:/Users/.../Distributors List.pdf"
"""
import json, re, sys, collections
import pypdf

DISTRICTS = [
    "ATTOCK", "BAHAWALNAGAR", "BAHAWALPUR", "BHAKKAR", "CHAKWAL", "CHINIOT", "DERA GHAZI KHAN", "FAISALABAD",
    "GUJRANWALA", "GUJRAT", "HAFIZABAD", "JHANG", "JHELUM", "KASUR", "KHANEWAL", "KHUSHAB", "LAHORE", "LAYYAH",
    "LODHRAN", "Mandi Bahauddin", "MIANWALI", "MULTAN", "Muzaffargarh", "NANKANA SAHIB", "NAROWAL", "OKARA",
    "PAKPATTAN", "RAHIM YAR KHAN", "Rajanpur", "RAWALPINDI", "SAHIWAL", "SARGODHA", "SHEIKHUPURA", "SIALKOT",
    "Toba Tek Singh", "VEHARI",
]
DISTRICTS.sort(key=len, reverse=True)
ROW = re.compile(r"^(\d{1,5}) (.+)$")
LIC = re.compile(r"\s(\d\d-\d{3}-\d{4}-\d+D)\s")
TYPE = re.compile(r"\s*-\s*\(\s*Distributor\s*\)\s*$")


def clean(s):
    return re.sub(r"\s+", " ", s).strip()


def main(path):
    text = "\n".join(p.extract_text() for p in pypdf.PdfReader(path).pages)
    # A row can wrap onto the next line: join lines that do not start with the next serial number.
    rows, expect = [], 1
    for line in text.splitlines():
        m = ROW.match(line)
        if m and int(m.group(1)) == expect:
            rows.append(m.group(2))
            expect += 1
        elif rows and not line.startswith("Sr."):
            rows[-1] += " " + line
    out, towns = [], collections.defaultdict(collections.Counter)
    for r in rows:
        d = next((x for x in DISTRICTS if r.lower().startswith(x.lower())), None)
        if not d:
            print("no district:", r[:80]); continue
        rest = r[len(d):]
        lm = LIC.search(" " + rest + " ")
        licence = lm.group(1) if lm else None
        head = rest[: rest.find(licence)] if licence else rest
        address = clean(rest[rest.find(licence) + len(licence):]) if licence else ""
        out.append({"district": d.title() if d.isupper() else d, "head": head, "licence": licence, "address": address})
        mm = re.match(r"^\s*(.*?)\s*M/S\s", head)
        if mm:
            towns[out[-1]["district"]][clean(mm.group(1))] += 1
    final = []
    for o in out:
        head = o["head"]
        mm = re.match(r"^\s*(.*?)\s*(M/S\s.*)$", head)
        if mm:
            town, name = clean(mm.group(1)), mm.group(2)
        else:  # a name without "M/S": the town is the longest town known for this district that begins it
            known = sorted(towns[o["district"]], key=len, reverse=True)
            town = next((t for t in known if head.strip().lower().startswith(t.lower())), "")
            name = head.strip()[len(town):]
        if not o["licence"] and re.search(r"-\s*\(\s*Distributors?\s*\)", name):  # a row with no licence number
            name, o["address"] = re.split(r"\s*-\s*\(\s*Distributors?\s*\)\s*", name, 1)
        if "Test Updated" in name:  # a test entry in the source list
            continue
        name = clean(TYPE.sub("", name))
        name = clean(re.sub(r"\(\s*DISTRIBUTOR\s*\)\s*$", "", name, flags=re.I))
        name = re.sub(r"^M/S\s+", "", name, flags=re.I)
        if not name:
            continue
        final.append({"district": o["district"], "town": town, "name": name, "licence": o["licence"], "address": o["address"]})
    json.dump(final, open("db/supplier-directory.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(len(rows), "rows,", len(final), "written;", len({f["district"] for f in final}), "districts")
    c = collections.Counter(f["district"] for f in final)
    print(sorted(c.items(), key=lambda x: -x[1])[:5])
    print("no licence:", sum(1 for f in final if not f["licence"]), " no town:", sum(1 for f in final if not f["town"]))


main(sys.argv[1])
