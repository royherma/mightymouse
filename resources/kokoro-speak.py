"""
Kokoro TTS with word timestamps.

Replaces the `mlx_audio.tts.generate` CLI for the Kokoro rung. Same WAV out, but
the CLI throws away the per-word alignment the model already computed: its
KokoroPipeline stamps every token with start_ts/end_ts (pipeline.py's
join_timestamps), and generate.py never reads them back. Calling the pipeline
directly is the only way to keep them.

Contract with tts.ts's speakWithKokoro():
  argv: <repo_id> <voice> <lang_code> <out_wav_path>, text on stdin
  stdout: one JSON object — {"words": [{"w","s","e"}, ...]}
  exit 0 only if the WAV was written; any failure exits non-zero and tts.ts
  falls down the ladder to `say`.

Nothing but that JSON may reach stdout — mlx/HF chatter goes to stderr.

--serve <repo_id> keeps the model loaded: prints {"ready": true}, then one JSON
line in ({"id","text","voice","lang","out"}) gives one JSON line out ({"id","ok","words"}).
"""

import contextlib
import json
import sys
import wave


def synth(pipeline, np, text: str, voice: str, out_path: str) -> list:
    chunks: list = []
    words: list = []
    # Each segment's timestamps restart at zero; offset by audio emitted so far.
    elapsed = 0.0
    for result in pipeline(text, voice=voice, speed=1.0):
        if result.audio is None:
            continue
        samples = np.asarray(result.audio).reshape(-1)
        for token in result.tokens or []:
            word = (token.text or "").strip()
            # Punctuation tokens would highlight the pause between words.
            if token.start_ts is None or token.end_ts is None:
                continue
            if not any(c.isalnum() for c in word):
                continue
            words.append({"w": word, "s": elapsed + token.start_ts, "e": elapsed + token.end_ts})
        chunks.append(samples)
        elapsed += len(samples) / SAMPLE_RATE

    if not chunks:
        raise RuntimeError("no audio")
    # Clip before the int16 cast: a float just over 1.0 wraps negative and clicks.
    pcm = np.clip(np.concatenate(chunks), -1.0, 1.0)
    with wave.open(out_path, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes((pcm * 32767).astype("<i2").tobytes())
    return words


def serve(repo_id: str) -> int:
    real_stdout = sys.stdout
    with contextlib.redirect_stdout(sys.stderr):
        import numpy as np
        from mlx_audio.tts.models.kokoro import KokoroPipeline
        from mlx_audio.tts.utils import load_model

        model = load_model(repo_id)
        pipelines: dict = {}
        real_stdout.write(json.dumps({"ready": True}) + "\n")
        real_stdout.flush()
        for line in sys.stdin:
            req: dict = {}
            try:
                req = json.loads(line)
                lang = req["lang"]
                if lang not in pipelines:
                    pipelines[lang] = KokoroPipeline(lang_code=lang, model=model, repo_id=repo_id)
                words = synth(pipelines[lang], np, req["text"], req["voice"], req["out"])
                reply = {"id": req.get("id"), "ok": True, "words": words}
            except Exception as err:  # noqa: BLE001 - one bad line must not kill the warm voice
                reply = {"id": req.get("id"), "ok": False, "error": str(err)}
            real_stdout.write(json.dumps(reply) + "\n")
            real_stdout.flush()
    return 0


def main() -> int:
    if len(sys.argv) == 3 and sys.argv[1] == "--serve":
        return serve(sys.argv[2])
    if len(sys.argv) != 5:
        print("usage: kokoro-speak.py <repo_id> <voice> <lang_code> <out.wav> | --serve <repo_id>", file=sys.stderr)
        return 2
    repo_id, voice, lang_code, out_path = sys.argv[1:5]
    text = sys.stdin.read().strip()
    if not text:
        return 3

    # mlx/torch imports print progress bars, so they stay inside the stdout guard.
    with contextlib.redirect_stdout(sys.stderr):
        import numpy as np
        from mlx_audio.tts.models.kokoro import KokoroPipeline
        from mlx_audio.tts.utils import load_model

        model = load_model(repo_id)
        pipeline = KokoroPipeline(lang_code=lang_code, model=model, repo_id=repo_id)
        try:
            words = synth(pipeline, np, text, voice, out_path)
        except RuntimeError:
            return 4

    json.dump({"words": words}, sys.stdout)
    return 0


SAMPLE_RATE = 24000


if __name__ == "__main__":
    sys.exit(main())
