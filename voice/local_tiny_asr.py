"""Private local captions for the agent and desktop preview. No audio files or remote services."""
import json
import sys
from concurrent.futures import ThreadPoolExecutor

import av
import numpy as np
from faster_whisper import WhisperModel
from faster_whisper.vad import VadOptions, get_speech_timestamps, get_vad_model


def transcribe(model, audio):
    segments, _ = model.transcribe(
        audio, language="en", beam_size=1, temperature=0,
        condition_on_previous_text=False, without_timestamps=True,
    )
    text = " ".join(segment.text.strip() for segment in segments).strip()
    if text:
        print(json.dumps(text), flush=True)


def run(rate):
    if rate not in (16000, 24000, 48000):
        raise ValueError("Unsupported sample rate")
    model = WhisperModel("tiny", device="cpu", compute_type="int8", cpu_threads=2,
                         local_files_only=True)
    get_vad_model()
    resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
    vad = VadOptions(min_speech_duration_ms=64, speech_pad_ms=0)
    # 320 ms per block, one block of pre-roll and two quiet blocks to finish.
    size = rate * 320 // 1000 * 4
    previous = None
    speech = []
    quiet = 0
    task = None
    with ThreadPoolExecutor(max_workers=1) as worker:
        print("ready", flush=True)
        while len(raw := sys.stdin.buffer.read(size)) == size:
            if task is not None and task.done():
                task.result()
                task = None
            block = np.frombuffer(raw, dtype="<f4")
            if rate != 16000:
                frame = av.AudioFrame.from_ndarray(block[None, :], format="flt", layout="mono")
                frame.sample_rate = rate
                block = np.concatenate([f.to_ndarray()[0] for f in resampler.resample(frame)])
            if get_speech_timestamps(block, vad):
                if not speech and previous is not None:
                    speech.append(previous)
                quiet = 0
            elif not speech:
                previous = block
                continue
            else:
                quiet += 1
            speech.append(block)
            previous = None
            if quiet >= 2 or len(speech) >= 38:
                # Bound each utterance to 12.16 seconds and never queue stale speech.
                if task is not None:
                    raise RuntimeError("Recognition backlog")
                task = worker.submit(transcribe, model, np.concatenate(speech))
                speech = []
                quiet = 0


if __name__ == "__main__":
    run(int(sys.argv[1]))
