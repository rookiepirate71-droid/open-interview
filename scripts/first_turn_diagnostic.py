"""Inspect first-turn dictation alternatives offline without launching either app."""
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

from desktop_inference import ANSWERS, fixtures, speech, words


# No reference text, context, custom vocabulary or transcript corrections.
# Use separate readers so requesting alternatives cannot alter the baseline.
READ_FIRST = r"""
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
foreach ($limit in 0,10) {
    $r = [System.Speech.Recognition.SpeechRecognitionEngine]::new([cultureinfo]'en-US')
    try {
        if ($limit) { $r.MaxAlternates = $limit }
        $r.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
        $r.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(850)
        $r.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(1200)
        $r.SetInputToWaveFile((Join-Path $PWD 'answer-1.wav'))
        $result = $r.Recognize([TimeSpan]::FromSeconds(15))
        if (!$result) { throw 'No result' }
        $alternatives = @()
        if ($limit) {
            $alternatives = @($result.Alternates | ForEach-Object { $_.Text })
        }
        [ordered]@{ top = $result.Text; alternatives = $alternatives } | ConvertTo-Json -Compress
    } finally { $r.Dispose() }
}
"""


def summarize(output):
    baseline, probe = [json.loads(line) for line in output.decode("utf-8-sig").splitlines()]
    reference = words(ANSWERS[0])
    original = words(baseline["top"])
    top = words(probe["top"])
    # Count distinct normalized hypotheses, including the selected one once.
    candidates = [top]
    for text in probe["alternatives"]:
        candidate = words(text)
        if candidate not in candidates:
            candidates.append(candidate)
    return {
        "baseline_exact": original == reference,
        "probe_exact": top == reference,
        "top_changed": original != top,
        "distinct_candidates": len(candidates),
        "exact_position": candidates.index(reference) + 1 if reference in candidates else None,
    }


def main():
    try:
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            fixtures(folder)
            digest = hashlib.sha256((folder / "answer-1.wav").read_bytes()).hexdigest()
            row = summarize(speech(folder, READ_FIRST))
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        print(json.dumps({"failure": "first_turn_diagnostic"}))
        return 2
    print(json.dumps({"fixture_sha256": digest, **row}))
    return int(not row["baseline_exact"])


if __name__ == "__main__":
    raise SystemExit(main())
