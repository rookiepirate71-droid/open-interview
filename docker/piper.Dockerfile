FROM python:3.12-slim-bookworm

ENV PIPER_DATA_DIR=/voices \
    PIPER_VOICE=en_US-ljspeech-medium

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl libespeak-ng1 && \
    rm -rf /var/lib/apt/lists/* && \
    python -m pip install --no-cache-dir 'piper-tts[http]==1.8.0' && \
    python -m piper.download_voices "$PIPER_VOICE" --download-dir "$PIPER_DATA_DIR" && \
    echo '6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22  /voices/en_US-ljspeech-medium.onnx' | sha256sum -c - && \
    echo '141d612cc0a95ed7efc1ca936b845c2364967f2e9217c5dbfcf69fc4d6c65860  /voices/en_US-ljspeech-medium.onnx.json' | sha256sum -c -

EXPOSE 5000
CMD ["python", "-m", "piper.http_server", "-m", "en_US-ljspeech-medium", "--data-dir", "/voices", "--host", "127.0.0.1", "--port", "5000"]
