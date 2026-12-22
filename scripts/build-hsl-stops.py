"""Generate compact offline stop-to-zone index from the official HSL GTFS export.
Usage: python3 scripts/build-hsl-stops.py /path/to/hsl.zip /path/to/hotspots.json
HSL data CC BY 4.0, https://www.hsl.fi/hsl/avoin-data.
Only stop locations and feed validity are stored; no passengers or vehicles.
"""
import csv, io, json, math, sys, zipfile
from pathlib import Path
archive, hotspots = sys.argv[1:3]
zones = json.loads(Path(hotspots).read_text())
def rows(archive, name):
    return csv.DictReader(io.TextIOWrapper(archive.open(name), encoding="utf-8-sig"))
def dist(a, b, x, y):
    return math.hypot((a-x)*111.2, (b-y)*111.2*math.cos(math.radians((a+x)/2)))
with zipfile.ZipFile(archive) as z:
    info = next(rows(z, "feed_info.txt"))
    index = {}
    for r in rows(z, "stops.txt"):
        try: lat, lng = float(r["stop_lat"]), float(r["stop_lon"])
        except (ValueError, KeyError): continue
        nearest = min(zones, key=lambda a: dist(a["lat"],a["lng"],lat,lng))
        if dist(nearest["lat"],nearest["lng"],lat,lng) <= 0.9:
            index[r["stop_id"]] = nearest["id"]
    result = {"source":"HSL GTFS, CC BY 4.0","feedStart":info["feed_start_date"],"feedEnd":info["feed_end_date"],"stopZones":index}
    Path("hsl-stop-zones.json").write_text(json.dumps(result,ensure_ascii=False,separators=(",",":"))+"\n")
    print(len(index),"indexed stops")
