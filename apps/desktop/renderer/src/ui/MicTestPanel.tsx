import { useEffect, useRef, useState } from "react";
import { Button, Notice } from "./components";
import { createToneWav, levelFromSamples } from "./micTest";

/**
 * A pre-interview check the candidate can run without leaving Settings: a live
 * level meter, a three-second recording they can hear back, and a speaker tone.
 * It uses the same device constraints as the interview.
 */
export function MicTest({
  deviceId,
  outputDeviceId,
}: {
  deviceId?: string;
  outputDeviceId?: string;
}) {
  const [level, setLevel] = useState(0);
  const [status, setStatus] = useState<string | undefined>();
  const [recordingUrl, setRecordingUrl] = useState<string | undefined>();
  const [testing, setTesting] = useState(false);
  const [recording, setRecording] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const frameRef = useRef<number | undefined>(undefined);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<number | undefined>(undefined);

  function stop() {
    if (frameRef.current !== undefined) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = undefined;
    }
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
    recorderRef.current?.state === "recording" && recorderRef.current.stop();
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void contextRef.current?.close().catch(() => undefined);
    contextRef.current = null;
    setLevel(0);
    setTesting(false);
    setRecording(false);
  }

  useEffect(() => stop, []);

  async function start() {
    stop();
    setStatus(undefined);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true,
      });
      streamRef.current = stream;
      const context = new AudioContext();
      contextRef.current = context;
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      const source = context.createMediaStreamSource(stream);
      source.connect(analyser);
      const buffer = new Float32Array(analyser.fftSize);
      setTesting(true);
      const tick = () => {
        analyser.getFloatTimeDomainData(buffer);
        setLevel(levelFromSamples(buffer));
        frameRef.current = window.requestAnimationFrame(tick);
      };
      tick();
    } catch (error) {
      setStatus(
        error instanceof Error
          ? error.message
          : "The microphone could not be opened.",
      );
    }
  }

  async function record() {
    if (!streamRef.current) {
      await start();
    }
    const stream = streamRef.current;
    if (!stream) return;
    if (typeof MediaRecorder === "undefined") {
      setStatus("This renderer cannot record audio.");
      return;
    }
    try {
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        if (recordingUrl) URL.revokeObjectURL(recordingUrl);
        setRecordingUrl(URL.createObjectURL(blob));
        setStatus("Recorded three seconds. Play it back below.");
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setStatus("Recording…");
      timerRef.current = window.setTimeout(() => {
        recorder.stop();
        setRecording(false);
      }, 3_000);
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "The recording could not start.",
      );
    }
  }

  async function playSpeakerTest() {
    const wav = createToneWav();
    const blob = new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    if (outputDeviceId && "setSinkId" in audio) {
      await (
        audio as HTMLAudioElement & { setSinkId(id: string): Promise<void> }
      )
        .setSinkId(outputDeviceId)
        .catch(() => undefined);
    }
    audio.addEventListener("ended", () => URL.revokeObjectURL(url), {
      once: true,
    });
    await audio.play().catch(() => {
      URL.revokeObjectURL(url);
      setStatus("The speaker test could not play.");
    });
  }

  return (
    <div className="mic-test">
      <p className="muted">
        Check the microphone and speaker before the interview. Nothing is
        uploaded or saved.
      </p>
      <progress
        max={100}
        value={level}
        aria-label="Microphone level"
        className="level-meter"
      />
      <div className="button-row">
        <Button onClick={() => void start()} disabled={testing || recording}>
          {testing ? "Listening…" : "Start level test"}
        </Button>
        <Button onClick={stop} disabled={!testing && !recording}>
          Stop
        </Button>
        <Button onClick={() => void record()} disabled={recording}>
          {recording ? "Recording…" : "Record 3 seconds"}
        </Button>
        <Button onClick={() => void playSpeakerTest()}>Play speaker test</Button>
      </div>
      {recordingUrl && (
        <audio controls src={recordingUrl} aria-label="Your recording" />
      )}
      {status && <Notice tone="info">{status}</Notice>}
    </div>
  );
}
