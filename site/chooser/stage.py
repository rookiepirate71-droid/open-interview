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


BASE = {
    "index.html": "b7cdc5d693eb33b99815ba08e2a180b92cf1f9110e691408ff2e9c26fbaa5663",
    "desktop.html": "ff00c8ca4cdb181bc7eba90756b442d74956235e8b9bdc5b790737308a2699b3",
}
BOOKMARKS = ("metrics", "progress", "answer", "motion", "desktop", "footer", "theme", "print-ink")


def restore_bookmarks(home):
    links = "".join(
        f'<a id="{key}" href="./desktop.html#{key}">Open desktop guide ({key})</a>'
        for key in BOOKMARKS
    )
    # Keep working links when scripts are disabled. Only forward known old hashes.
    style = """
<style>
#old-links a { display: none }
#old-links a:target { display: block; padding: 1rem; text-decoration: underline }
</style>
"""
    home = home.replace("</head>", style + "</head>")
    fragment = f"""
<div id="old-links">{links}</div>
<script>
(() => {{
  function forwardBookmark() {{
    const target = document.getElementById(location.hash.slice(1))
    if (target?.parentElement?.id === 'old-links') location.replace(target.href)
  }}
  window.addEventListener('hashchange', forwardBookmark)
  forwardBookmark()
}})()
</script>
"""
    return home.replace("</body>", fragment + "</body>")


def record(blob):
    return {"bytes": len(blob), "sha256": hashlib.sha256(blob).hexdigest()}


def stage(root):
    manifest = root / "build-manifest.json"
    meta = json.loads(manifest.read_text(encoding="utf-8"))
    for name, digest in BASE.items():
        if record((root / name).read_bytes())["sha256"] != digest:
            raise ValueError(f"Pages {name} changed. Review before staging.")
    for name, expected in meta["assets"].items():
        if record((root / name).read_bytes()) != expected:
            raise ValueError(f"Manifest mismatch for {name}")
    data = json.loads((HERE / "data.json").read_text(encoding="utf-8"))
    cards = Template((HERE / "chooser.html").read_text(encoding="utf-8")).substitute(
        source=escape(data["source"][:8]),
        run=int(data["run"]),
        speech="".join(
            f'<tr><th scope="row">{escape("System default" if voice == "default" else voice)}</th>'
            f'<td>{int(scores["rune"])}/5</td><td>{int(scores["blood"])}/5</td></tr>'
            for voice, scores in data["speech"].items()
        ),
        evidence=f'{REPO}/actions/runs/{int(data["run"])}',
        hashes="".join(f"<p>{name} ZIP <code>{escape(data['archives'][name])}</code></p>"
                       for name in ("Rune", "Blood")),
        Rune=download("Rune", data["Rune"]),
        Blood=download("Blood", data["Blood"]),
        comparison="".join(map(measurement, data["measurements"])) or
        "<p>No matched results yet. A fair comparison needs both builds to run "
        "the same task on the same hardware.</p>",
    )
    html = (root / "desktop.html").read_text(encoding="utf-8")
    start = html.index('<div id="chooser">', html.index('<section id="install">'))
    end = html.index('<div class="actions">', start)
    css = (HERE / "chooser.css").read_text(encoding="utf-8")
    desktop = html[:html.index("<style>")] + f"<style>\n{css}" + html[html.index("</style>"):start]
    home = (root / "index.html").read_text(encoding="utf-8")
    pages = {"desktop.html": desktop + cards + html[end:], "index.html": restore_bookmarks(home)}
    for name, content in pages.items():
        blob = content.encode()
        meta["assets"][name] = record(blob)
        (root / name).write_bytes(blob)
    manifest.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    stage(Path(sys.argv[1]))
