"""Real loopback protocol server with a fake engine; no model or devices."""
import asyncio
import base64
import sys
import time
from pathlib import Path

import numpy as np
from aiohttp import WSMsgType, web


class FakeEngine:
    frame_size = 4

    def inject_context_span(self, reference):
        return 1

    def step(self, pcm):
        return {"agent_pcm": np.ones(4, dtype=np.float32), "text_token": 7}

    def decode_text(self, tokens):
        return "estimated model words"


def standalone_app(engine, sample_rate):
    """Exercise the external-controller wire protocol in a standalone checkout."""
    async def handle(request):
        if "Origin" in request.headers:
            raise web.HTTPForbidden()
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        await ws.send_json(dict(type="ready", sample_rate=sample_rate, frame_size=engine.frame_size))
        start = await ws.receive_json()
        if start["type"] != "start" or start["mode"] != "external":
            raise ValueError("Expected external start")
        identity = {key: start[key] for key in ("session_id", "turn_id", "version")}
        await ws.send_json(dict(type="started", mode="external", **identity))
        await ws.send_json(dict(type="clear", reason="start", **identity))

        context = None
        injected = False
        async for message in ws:
            if message.type == WSMsgType.TEXT:
                data = message.json()
                if data["session_id"] != identity["session_id"]:
                    raise ValueError("Session changed")
                if data["type"] == "state":
                    if data["version"] <= identity["version"] or data["turn_id"] < identity["turn_id"]:
                        raise ValueError("Stale state")
                    identity.update(turn_id=data["turn_id"], version=data["version"])
                    context = None
                    await ws.send_json(dict(type="clear", reason="state_changed", **identity))
                    await ws.send_json(dict(type="state_ack", status="accepted", **identity))
                elif (data["type"] == "context" and context is None
                      and all(data[k] == v for k, v in identity.items())
                      and data["visibility"] == "model" and data["reference"].strip()
                      and data["expires_at"] > time.time()):
                    context = data
                    injected = False
                    await ws.send_json(dict(type="context_ack", status="accepted", frames=None, **identity))
                else:
                    raise ValueError("Unexpected control message")
                continue

            if message.type != WSMsgType.BINARY or len(message.data) != engine.frame_size * 4:
                raise ValueError("Expected one float32 frame")
            if context is None or context["expires_at"] <= time.time():
                continue
            if not injected:
                frames = engine.inject_context_span(context["reference"])
                await ws.send_json(dict(type="context_ack", status="injected", frames=frames, **identity))
                injected = True
            result = engine.step(np.frombuffer(message.data, dtype="<f4"))
            pcm = base64.b64encode(result["agent_pcm"].astype("<f4").tobytes()).decode("ascii")
            output = dict(expires_at=context["expires_at"], **identity)
            await ws.send_json(dict(type="audio", output_allowed=True, pcm_f32le=pcm, **output))
            text = engine.decode_text([result["text_token"]])
            await ws.send_json(dict(type="model_text", final=False, text=text, **output))
        return ws

    app = web.Application()
    app.router.add_get("/ws", handle)
    return app


async def main():
    # Keep exercising the real server in the full workspace. Never mask import
    # failures in an installed parent server or its dependencies.
    parent = Path(__file__).resolve().parents[2]
    if (parent / "interview_server.py").is_file():
        sys.path.insert(0, str(parent))
        from interview_server import create_app

        app = create_app(FakeEngine(), 24000, lambda engine: None)
    else:
        print("Using standalone duplex protocol fixture", file=sys.stderr)
        app = standalone_app(FakeEngine(), 24000)
    runner = web.AppRunner(app)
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
