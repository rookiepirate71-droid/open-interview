"""Synthetic Windows desktop comparison. See docs/desktop-comparison.md."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

ANSWERS = ("I saved my team two hours every week.", "I checked the numbers every day.")
VOICES = ("Microsoft David Desktop", "Microsoft Zira Desktop")
QUESTION = "Tell me about a problem you solved for a team. What did you do?"
PROBE = "You mentioned a number. How did you verify it, and which part was your own contribution?"
FEEDBACK = ("I heard a quantity and a first person statement. "
            "Check the transcript and connect your action to the result.")
EVENTS = [
    "Speaking|" + QUESTION, "Listening|Answer 1 of 2. Speak now, then pause to finish.",
    "Answer|" + ANSWERS[0], "Speaking|" + PROBE,
    "Listening|Answer 2 of 2. Speak now, then pause to finish.", "Answer|" + ANSWERS[1],
    "Speaking|" + FEEDBACK, "Complete|" + FEEDBACK,
]


class GateFailure(ValueError):
    pass


def require(condition, reason):
    if not condition:
        raise GateFailure(reason)


def words(text):
    return ["two" if w == "2" else w for w in re.findall(r"\w+", text.lower())]


def recognition(answers):
    # Narrow diagnostic for the two observed verb substitutions. Never grade
    # arbitrary synonyms, dropped words or changed quantities as equivalent.
    variants = ("I save my team two hours every week.", "I check the numbers every day.")
    exact = [words(a) == words(e) for a, e in zip(answers, ANSWERS, strict=True)]
    semantic = [ok or words(a) == words(v)
                for ok, a, v in zip(exact, answers, variants, strict=True)]
    return dict(exact=exact, semantic=semantic)


def check_events(lines, row=None):
    if row is None:
        row = {}
    events = [x for x in lines if not re.fullmatch(r"(Input|Output)\|([0-9]{1,2}|100)", x)]
    require(len(events) == len(EVENTS), "event_count")
    require(all(events[i].startswith("Answer|") for i in (2, 5)), "answer_tag")
    row.update(recognition([events[i].split("|", 1)[1] for i in (2, 5)]))
    row["routing"] = all(actual == expected for i, (actual, expected)
                         in enumerate(zip(events, EVENTS)) if i not in (2, 5))
    require(row["routing"], "routing")
    for i, ok in zip((2, 5), row["exact"]):
        require(ok, f"recognition_{i}")


# Each tuple is a request and the expected active flag, answer count and acceptance.
TOGGLE = {"op": "click", "key": "toggle-session"}
START = (TOGGLE, True, 0, True)
REPLAY = [
    ({"op": "state"}, False, 0, True), START,
    (TOGGLE, False, 0, True),
    ({"op": "speech", "line": "Answer|Late"}, False, 0, False),
    START, ({"op": "speech", "line": "Error|Synthetic failure"}, False, 0, True),
    START,
    *(({"op": "speech", "line": event}, i < 7, int(i >= 2) + int(i >= 5), True)
      for i, event in enumerate(EVENTS)),
    ({"op": "click", "key": "clear-transcript"}, False, 0, True),
]


def check_agent(app, output, code):
    # Both drivers return 1 for the deliberate late event, then continue reading.
    lines = output.splitlines()
    require(code == 1 and len(lines) == len(REPLAY), "agent_exit")
    for n, (line, (_, active, count, accepted)) in enumerate(zip(lines, REPLAY), 1):
        reply = json.loads(line)
        state = reply["state"]
        require(reply["n"] == n and reply["ok"] is accepted and
                state["mode"] == "interview" and state["active"] is active and
                state["answers"] == count, f"transition_{n}")
        if app == "rune":
            require(state["scoring"] is False, "unverified_score")
        else:
            require(state["rate"] == 0, "speed")
        if n == len(REPLAY) - 1:
            expected = "Complete: " + FEEDBACK if app == "rune" else "Practice complete"
            require(state["status"] == expected, "completion")
    require(FEEDBACK not in lines[-1], "clear")


def speech(folder, script):
    command = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Speech; " + script
    result = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
                            cwd=folder, capture_output=True, timeout=90)
    require(result.returncode == 0, "windows_speech")
    return result.stdout


def fixtures(folder, voice=None, rate=0):
    # All PowerShell literals come from this fixed list, even for CLI callers.
    if voice not in (None, *VOICES) or type(rate) is not int or not -2 <= rate <= 2:
        raise ValueError("unsupported fixture")
    select = ""
    if voice:
        select = f"$s.SelectVoice('{voice}'); if ($s.Voice.Name -ne '{voice}') {{ throw 'voice' }}"
    if voice or rate:
        select += f"\n        $s.Rate = {rate}"
    speech(folder, f"""
    $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
    try {{
        {select}
        $i = 0
        foreach ($text in @('{ANSWERS[0]}','{ANSWERS[1]}')) {{
            $i++
            $s.SetOutputToWaveFile((Join-Path $PWD "answer-$i.wav"))
            $s.Speak($text)
            $s.SetOutputToNull()
        }}
    }} finally {{ $s.Dispose() }}
    """)


def dictation_control(folder):
    # Same WAVs and general en-US grammar as speech.ps1, outside both apps.
    output = speech(folder, """
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $r = [System.Speech.Recognition.SpeechRecognitionEngine]::new([cultureinfo]'en-US')
    try {
        $r.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
        $r.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(850)
        $r.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(1200)
        foreach ($i in 1,2) {
            $r.SetInputToWaveFile((Join-Path $PWD "answer-$i.wav"))
            $result = $r.Recognize([TimeSpan]::FromSeconds(15))
            [Console]::WriteLine([string]$result.Text)
            $r.SetInputToNull()
        }
    } finally { $r.Dispose() }
    """)
    return recognition(output.decode("utf-8-sig").splitlines())


def verify_audio(folder):
    speech(folder, """
    foreach ($name in 'question','followup','feedback') {
        $wav = Join-Path $PWD "$name.wav"
        if ((Get-Item -LiteralPath $wav).Length -lt 16000) { throw 'short' }
        $r = [System.Speech.Recognition.SpeechRecognitionEngine]::new([cultureinfo]'en-US')
        try {
            $r.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
            $r.SetInputToWaveFile($wav)
            if (!$r.Recognize().Text) { throw 'silent' }
        } finally { $r.Dispose() }
    }
    """)


def sample(app, exe, kind, source, row):
    with tempfile.TemporaryDirectory(prefix="oi qa ") as tmp:
        folder = Path(tmp)
        env = dict(os.environ, TEMP=tmp, TMP=tmp, APPDATA=tmp, LOCALAPPDATA=tmp)
        if kind == "replay":
            args = ["--agent"]
            data = "".join(json.dumps(step[0]) + "\n" for step in REPLAY).encode()
        else:
            args = ["--voice-check", tmp]
            data = b""
            for i in (1, 2):
                shutil.copy(source / f"answer-{i}.wav", folder)
            if kind == "corrupt":
                (folder / "answer-2.wav").write_bytes(b"invalid")
        start = time.perf_counter()
        proc = subprocess.Popen([exe, *args], cwd=tmp, env=env, stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            out, _ = proc.communicate(data, timeout=90)
        except subprocess.TimeoutExpired:
            subprocess.run(["taskkill.exe", "/PID", str(proc.pid), "/T", "/F"],
                           capture_output=True, timeout=10)
            proc.kill()
            proc.wait(timeout=5)
            raise
        row["process_ms"] = round((time.perf_counter() - start) * 1000, 3)
        lines = out.decode("utf-8-sig").splitlines()
        if kind == "replay":
            check_agent(app, out.decode("utf-8-sig"), proc.returncode)
        elif kind == "corrupt":
            require(proc.returncode == 1 and any(x.startswith("Error|") for x in lines)
                    and sum(x.startswith("Answer|") for x in lines) == 1
                    and not any(x.startswith("Complete|") for x in lines)
                    and not (folder / "feedback.wav").exists(), "corrupt_handling")
        else:
            require(proc.returncode == 0, "voice_exit")
            try:
                check_events(lines, row)
            except GateFailure as error:
                row["failure"] = str(error)
            row["audio"] = False
            verify_audio(folder)
            row["audio"] = True
            if "failure" in row:
                raise GateFailure(row["failure"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for app in ("rune", "blood"):
        parser.add_argument("--" + app, required=True, type=Path)
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--voice", choices=VOICES, help="synthetic fixture voice (default: Windows default)")
    args = parser.parse_args()
    if os.name != "nt" or args.runs < 1:
        parser.error("requires Windows and positive runs")
    apps = {a: getattr(args, a).resolve(strict=True) for a in ("rune", "blood")}
    hashes = {a: hashlib.sha256(p.read_bytes()).hexdigest() for a, p in apps.items()}
    if hashes["rune"] == hashes["blood"]:
        parser.error("provide distinct desktop executables")
    print(json.dumps({"sha256": hashes, "voice": args.voice or "system default"}))
    failed = False
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp)
        try:
            fixtures(source, args.voice)
        except (OSError, ValueError, subprocess.SubprocessError):
            print(json.dumps({"failure": "fixture_setup"}))
            return 1
        control = {"fixture_sha256": {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                                      for p in source.glob("answer-*.wav")}}
        try:
            control["dictation"] = dictation_control(source)
        except (OSError, ValueError, subprocess.SubprocessError):
            control["failure"] = "dictation_control"
            failed = True
        print(json.dumps(control), flush=True)
        for kind in ("replay", "corrupt", "voice"):
            samples = {a: [] for a in apps}
            outcomes = {a: dict(exact=0, semantic=0, routing=0, audio=0) for a in apps}
            for i in range(args.runs + 1):
                for app in (reversed(apps) if i % 2 else apps):
                    row = dict(app=app, kind=kind, run=i, warmup=i == 0)
                    try:
                        sample(app, apps[app], kind, source, row)
                        if i:
                            samples[app].append(row["process_ms"])
                    except subprocess.TimeoutExpired:
                        row["failure"] = "timeout"
                    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as exc:
                        row["failure"] = str(exc) if isinstance(exc, GateFailure) else type(exc).__name__
                    if kind == "voice" and i:
                        for key in outcomes[app]:
                            if key in row:
                                value = row[key]
                                outcomes[app][key] += int(all(value) if isinstance(value, list) else value)
                    failed |= "failure" in row
                    print(json.dumps(row), flush=True)
            for app, times in samples.items():
                times.sort()
                summary = dict(app=app, kind=kind, passed=len(times), failed=args.runs-len(times))
                if kind == "voice":
                    summary["passes"] = outcomes[app]
                if times:
                    for p in (50, 95):
                        summary[f"p{p}_ms"] = times[math.ceil(len(times)*p/100)-1]
                print(json.dumps(summary))
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
