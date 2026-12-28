"""Inspect first-turn dictation alternatives offline without launching either app."""
import argparse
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


def summarize(output, *, ranks=False):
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
    row = {
        "baseline_exact": original == reference,
        "probe_exact": top == reference,
        "top_changed": original != top,
        "distinct_candidates": len(candidates),
        "exact_position": candidates.index(reference) + 1 if reference in candidates else None,
    }
    if ranks:
        row["hypotheses"] = [" ".join(phrase) for phrase in candidates]
        row["verb_positions"] = [i for i, phrase in enumerate(candidates, 1)
                                 if reference[1] in phrase]
        row["stem_positions"] = [i for i, phrase in enumerate(candidates, 1)
                                 if "save" in phrase]
    return row


def trial(voice, rate):
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        if voice is None:
            fixtures(folder)
        else:
            # Fixed synthetic inputs only. The reader runs in a separate process.
            speech(folder, f"""
            $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
            try {{
                $s.SelectVoice('{voice}')
                if ($s.Voice.Name -ne '{voice}') {{ throw 'Unexpected voice' }}
                $s.Rate = {rate}
                $s.SetOutputToWaveFile((Join-Path $PWD 'answer-1.wav'))
                $s.Speak('{ANSWERS[0]}')
                $s.SetOutputToNull()
            }} finally {{ $s.Dispose() }}
            """)
        digest = hashlib.sha256((folder / "answer-1.wav").read_bytes()).hexdigest()
        row = summarize(speech(folder, READ_FIRST), ranks=voice is not None)
        return dict(voice=voice, rate=rate, fixture_sha256=digest, **row)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--matrix", action="store_true")
    args = parser.parse_args()
    cases = [(None, 0)]
    if args.matrix:
        cases = [(voice, rate) for voice in ("Microsoft David Desktop", "Microsoft Zira Desktop")
                 for rate in (0, -1, 1, -2, 2)]
    status = 0
    for voice, rate in cases:
        try:
            row = trial(voice, rate)
            status = max(status, int(not row["baseline_exact"]))
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
            row = dict(voice=voice, rate=rate, failure="first_turn_diagnostic")
            status = 2
        print(json.dumps(row), flush=True)
    return status


if __name__ == "__main__":
    raise SystemExit(main())
