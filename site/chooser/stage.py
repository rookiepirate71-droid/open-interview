"""Apply a reviewed static overlay to a disposable Pages checkout."""
import hashlib
import json
import math
import re
import sys
from base64 import b64encode
from html import escape
from io import BytesIO
from pathlib import Path
from string import Template

HERE = Path(__file__).parent
REPO = "https://github.com/rookiepirate71-droid/voice2voice"


def download(name, candidate):
    if candidate is None:
        return "Download on hold"
    url = candidate["url"]
    if candidate["verified"] is not True or not re.fullmatch(
        re.escape(REPO) + r"/releases/download/[\w-][\w.-]*/[\w-][\w.-]*\.zip", url
    ):
        raise ValueError("Expected a verified, versioned release asset")
    digest = candidate["sha256"]
    if not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("Expected a verified SHA-256 digest")
    return (f'<a href="{url}">Download {name} for Windows x64</a>'
            f'<br>SHA-256 <code>{digest}</code>')


def measurement(row):
    values = [row["Rune"], row["Blood"]]
    if row["verified"] is not True or not all(
        type(v) in (int, float) and math.isfinite(v) and v >= 0 for v in values
    ):
        raise ValueError("Expected two verified nonnegative measurements")
    if not all(row[key].strip() for key in ("metric", "unit", "method")):
        raise ValueError("Missing benchmark context")

    from matplotlib.figure import Figure

    fig = Figure(figsize=(4, 1), layout="constrained")
    ax = fig.subplots()
    ax.barh(["Rune", "Blood"], values, color=["#a33217", "#15564f"])
    ax.invert_yaxis()
    ax.set_xlim(0, max(values) or 1)
    ax.spines[:].set_visible(False)
    ax.tick_params(length=0, labelsize=13)
    ax.set_xticks([])
    buf = BytesIO()
    fig.savefig(buf, format="png", transparent=True, dpi=180, metadata={"Software": None})
    image = b64encode(buf.getvalue()).decode()
    unit = escape(row["unit"])
    return (
        f'<figure><strong>{escape(row["metric"])}</strong>'
        f'<img alt="" src="data:image/png;base64,{image}">'
        f'<figcaption>Rune {values[0]} {unit} · Blood {values[1]} {unit}</figcaption>'
        f'<p>{escape(row["method"])}</p></figure>'
    )


def stage(root):
    index = root / "index.html"
    manifest = root / "build-manifest.json"
    if hashlib.sha256(index.read_bytes()).hexdigest() != (
        "0b32ac722d37ba8c1d05e2c402b10ae5c38b8cf9e8500a693650e0afa54a35d3"
    ):
        raise ValueError("Pages homepage changed. Review before staging.")
    data = json.loads((HERE / "data.json").read_text(encoding="utf-8"))
    cards = Template((HERE / "chooser.html").read_text(encoding="utf-8")).substitute(
        evidence=f'{REPO}/actions/runs/{int(data["run"])}',
        hashes="".join(f"<p>{name} ZIP <code>{escape(data['archives'][name])}</code></p>"
                       for name in ("Rune", "Blood")),
        Rune=download("Rune", data["Rune"]),
        Blood=download("Blood", data["Blood"]),
        comparison="".join(map(measurement, data["measurements"])) or
        "<p>No matched results yet. A fair comparison needs both builds to run "
        "the same task on the same hardware.</p>",
    )
    html = index.read_text(encoding="utf-8").replace(
        "https://github.com/rookiepirate71-droid/open-interview", REPO
    )
    start = html.index("<small", html.index('<section id="install">'))
    end = html.index('<div class="actions">', start)
    css = (HERE / "chooser.css").read_text(encoding="utf-8")
    output = (html[:start] + cards + html[end:]).replace(
        "</head>", f"<style>\n{css}</style>\n</head>"
    ).encode()
    meta = json.loads(manifest.read_text(encoding="utf-8"))
    meta["assets"]["index.html"] = {
        "bytes": len(output), "sha256": hashlib.sha256(output).hexdigest()
    }
    index.write_bytes(output)
    manifest.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    stage(Path(sys.argv[1]))
