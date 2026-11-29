# Open Interview

Voice-first placement interview practice for students. Hear a question, answer aloud, get a targeted follow-up, and read feedback tied to your exact words.

Built for the Inclusive Education track of Scaler × Wispr Flow, Round 2.

- [YouTube demo](https://youtu.be/aJ4vMHBx7dk)
- [Pitch deck](submission/open-interview-scaler-round-2-pitch.pdf)
- [Interactive preview](https://open-interview-websi-hsdtagrs.onslate.in/demo.html)

The walkthrough shows the Electron desktop using synthesized voices and scripted local provider responses.

## Run the Electron app with Docker

With Docker Desktop running in Linux container mode (or Docker Engine with Compose), run:

    docker compose up --build

The first boot downloads the images and models, including the roughly 2 GB Ollama model. No provider API keys are required. Once the desktop service starts, open an RDP client and connect to **127.0.0.1:3390**.

- Session: **Xorg**
- Username: **interview**
- Password: **openinterview**
- Windows shortcut: `mstsc /v:127.0.0.1:3390`

Enable microphone redirection and play remote sound on the local device in your RDP client. The Electron app opens inside the remote desktop. For practice, choose the installed Ollama model, add a short role description, approve the draft rubric, and start a voice interview.

Stop the stack with `docker compose down`. Named volumes keep the models and interview data between runs.

## Run from source

Install Node.js 24 and pnpm, then run `pnpm install --frozen-lockfile` and `pnpm dev`. The local voice path uses Ollama, whisper.cpp and Piper. Docker supplies these services for the Compose path.