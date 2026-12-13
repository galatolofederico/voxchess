#!/usr/bin/env python3
"""Build the English and Italian VoxChess speech assets with Kokoro on CPU."""

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
from urllib.request import urlopen
import wave

ROOT = Path(__file__).resolve().parents[1]
VOCABULARY = ROOT / "src/speech/output/vocabulary.json"
FILES = "abcdefgh"
RANKS = "12345678"
SAMPLE_RATE = 24000
VOICES = {"en": ("en-us", "af_heart"), "it": ("it", "if_sara")}
RELEASE = (
    "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1"
)
MODEL = "kokoro-v1.0.int8.onnx"
VOICES_FILE = "voices-v1.0.bin"
DIGESTS = {
    MODEL: "ae315a79b623f244700e4afb9246c46a26066782e049ba174bf3ba433970ee9c",
    VOICES_FILE: "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}
ENGLISH_FILES = dict(zip(FILES, ("ˈA", "bˈi", "sˈi", "dˈi", "ˈi", "ˈɛf", "ʤˈi", "ˈAʧ")))
PHONEME_MAP = {
    "a^ɪ": "I", "a^ʊ": "W", "d^z": "ʣ", "d^ʒ": "ʤ", "e^ɪ": "A",
    "o^ʊ": "O", "ə^ʊ": "Q", "t^s": "ʦ", "t^ʃ": "ʧ", "ɔ^ɪ": "Y",
}


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def acquire(cache, name, override=None):
    if override is not None:
        if digest(override) != DIGESTS[name]:
            raise ValueError(f"Unexpected SHA-256 for {override}")
        return override

    cache.mkdir(parents=True, exist_ok=True)
    path = cache / name
    if path.exists() and digest(path) == DIGESTS[name]:
        return path

    print(f"Downloading {name}", flush=True)
    with tempfile.NamedTemporaryFile(dir=cache, delete=False) as file:
        temporary = Path(file.name)
        try:
            with urlopen(f"{RELEASE}/{name}", timeout=120) as response:
                while data := response.read(1024 * 1024):
                    file.write(data)
            file.close()
            if digest(temporary) != DIGESTS[name]:
                raise ValueError(f"Unexpected SHA-256 for {name}")
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
    return path


def vocabulary():
    return json.loads(VOCABULARY.read_text(encoding="utf-8"))


def token_names(entries):
    return (
        list(entries["phrases"])
        + [f"file_{file}" for file in FILES]
        + [f"rank_{rank}" for rank in RANKS]
        + [f"{file}{rank}" for file in FILES for rank in RANKS]
    )


def phonemizer(language):
    from phonemizer.backend import EspeakBackend

    backend = EspeakBackend(
        language, preserve_punctuation=True, with_stress=True,
        tie="^", language_switch="remove-flags",
    )

    def phonemes(text):
        result = backend.phonemize([text])[0].strip()
        for source, target in PHONEME_MAP.items():
            result = result.replace(source, target)
        result = result.replace("^", "")
        if language == "en-us":
            result = result.replace("ː", "").replace("ɾ", "T").replace("ʔ", "t")
        return result

    return phonemes


def script_phonemes(language, entries):
    phonemes = phonemizer(VOICES[language][0])
    words = {token: phonemes(text) for token, text in entries["phrases"].items()}
    file_names = {file: phonemes(text) for file, text in zip(FILES, entries["files"])}
    if language == "en":
        file_names = ENGLISH_FILES

    rank_names = {rank: phonemes(text) for rank, text in zip(RANKS, entries["ranks"])}
    words.update({f"file_{file}": spoken for file, spoken in file_names.items()})
    words.update({f"rank_{rank}": spoken for rank, spoken in rank_names.items()})
    # Treat a square as two explicit words. The phonemizer can weaken Italian
    # letter names like "di" when the pair is sent as ordinary running text.
    words.update({
        f"{file}{rank}": f"{file_names[file]} {rank_names[rank]}"
        for file in FILES
        for rank in RANKS
    })
    return words


def pcm(samples):
    import numpy as np

    samples = np.asarray(samples).reshape(-1).copy()
    if not samples.size or not np.isfinite(samples).all():
        raise ValueError("Invalid synthesized audio")
    peak = np.max(np.abs(samples))
    if peak == 0:
        raise ValueError("Silent synthesized audio")

    # Retain low-energy consonants with a low silence floor and padded bounds.
    audible = np.flatnonzero(np.abs(samples) > peak * 10 ** (-53 / 20))
    start = max(0, audible[0] - round(SAMPLE_RATE * 0.016))
    end = min(len(samples), audible[-1] + round(SAMPLE_RATE * 0.035) + 1)
    samples = samples[start:end]
    rms = np.sqrt(np.mean(samples ** 2))
    gain = min(10 ** (-20 / 20) / rms, 10 ** (-2 / 20) / peak, 10 ** (12 / 20))
    samples *= gain
    fade = min(round(SAMPLE_RATE * 0.004), len(samples) // 2)
    if fade:
        ramp = np.linspace(0, 1, fade)
        samples[:fade] *= ramp
        samples[-fade:] *= ramp[::-1]
    return np.round(samples * 32767).astype("<i2")


def wav_file(samples):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(SAMPLE_RATE)
        file.writeframes(samples.tobytes())
    return buffer.getvalue()


def atomic_write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            file.write(data)
            file.close()
            temporary.chmod(0o644)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def generate(output, cache, model_override, voices_override):
    import onnxruntime as ort
    from kokoro_onnx import Kokoro

    model = acquire(cache, MODEL, model_override)
    voices = acquire(cache, VOICES_FILE, voices_override)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(model), options, providers=["CPUExecutionProvider"])
    kokoro = Kokoro.from_session(session, str(voices))

    for language, entries in vocabulary().items():
        _, voice = VOICES[language]
        directory = output / language
        directory.mkdir(parents=True, exist_ok=True)
        clips = {}
        for token, phonemes in script_phonemes(language, entries).items():
            samples, sample_rate = kokoro.create(phonemes, voice, is_phonemes=True, trim=False)
            if sample_rate != SAMPLE_RATE:
                raise ValueError(f"Unexpected sample rate: {sample_rate}")
            samples = pcm(samples)
            data = wav_file(samples)
            filename = f"{token}.wav"
            atomic_write(directory / filename, data)
            clips[token] = {
                "path": filename,
                "durationMs": round(len(samples) * 1000 / SAMPLE_RATE, 3),
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            }
        manifest = {
            "version": 1,
            "language": language,
            "voice": voice,
            "sampleRate": SAMPLE_RATE,
            "clips": clips,
        }
        atomic_write(
            directory / "manifest.json",
            (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode(),
        )
        print(f"Generated {len(clips)} {language} clips with {voice}", flush=True)


def verify(output):
    for language, entries in vocabulary().items():
        directory = output / language
        manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
        if (
            manifest["version"] != 1
            or manifest["language"] != language
            or manifest["voice"] != VOICES[language][1]
            or manifest["sampleRate"] != SAMPLE_RATE
            or set(manifest["clips"]) != set(token_names(entries))
        ):
            raise ValueError(f"Invalid manifest for {language}")
        for token, clip in manifest["clips"].items():
            path = directory / f"{token}.wav"
            if (
                clip["path"] != path.name
                or clip["bytes"] != path.stat().st_size
                or clip["sha256"] != digest(path)
            ):
                raise ValueError(f"Invalid or corrupt asset {path}")
            with wave.open(str(path), "rb") as file:
                if (
                    file.getnchannels() != 1
                    or file.getsampwidth() != 2
                    or file.getframerate() != SAMPLE_RATE
                    or file.getnframes() == 0
                    or clip["durationMs"] != round(file.getnframes() * 1000 / SAMPLE_RATE, 3)
                ):
                    raise ValueError(f"Invalid WAV metadata {path}")
        print(f"Verified {len(manifest['clips'])} {language} clips", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "public/audio")
    parser.add_argument(
        "--cache", type=Path,
        default=Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache")) / "voxchess/kokoro",
    )
    parser.add_argument("--model", type=Path)
    parser.add_argument("--voices", type=Path)
    parser.add_argument("--verify", action="store_true", help="Only verify an existing build.")
    args = parser.parse_args()
    if not args.verify:
        generate(args.output, args.cache, args.model, args.voices)
    verify(args.output)


if __name__ == "__main__":
    main()
