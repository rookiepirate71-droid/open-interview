"""Real loopback protocol server with a fake engine; no model or devices."""
import asyncio
import sys

sys.path.insert(0, "..")
import numpy as np
from aiohttp import web
from interview_server import create_app


class FakeEngine:
    frame_size = 4

    def inject_context_span(self, reference):
        return 1

    def step(self, pcm):
        return {"agent_pcm": np.ones(4, dtype=np.float32), "text_token": 7}

    def decode_text(self, tokens):
        return "estimated model words"


async def main():
    runner = web.AppRunner(create_app(FakeEngine(), 24000, lambda engine: None))
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    print(site._server.sockets[0].getsockname()[1], flush=True)
    try:
        await asyncio.Event().wait()
    finally:
        await runner.cleanup()


if __name__ == "__main__":
    asyncio.run(main())
