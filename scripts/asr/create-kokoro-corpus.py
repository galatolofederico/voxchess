#!/usr/bin/env python3
"""Generate a natural synthetic copy of the development ASR benchmark corpus."""

import argparse
import hashlib
import io
import json
from pathlib import Path
import tempfile
from urllib.request import urlopen
import wave

import numpy as np
import onnxruntime as ort
from kokoro_onnx import Kokoro

ROOT = Path(__file__).resolve().parents[2]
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
PHONEME_MAP = {
    "a^ɪ": "I", "a^ʊ": "W", "d^z": "ʣ", "d^ʒ": "ʤ", "e^ɪ": "A",
    "o^ʊ": "O", "ə^ʊ": "Q", "t^s": "ʦ", "t^ʃ": "ʧ", "ɔ^ɪ": "Y",
}


def pcm(samples):
    samples = np.asarray(samples, dtype=np.float64).reshape(-1).copy()
    if not samples.size or not np.isfinite(samples).all():
        raise ValueError("Invalid synthesized audio")
    peak = np.max(np.abs(samples))
    if peak == 0:
        raise ValueError("Silent synthesized audio")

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


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def acquire(cache, name):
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, default=ROOT / "tests" / "fixtures" / "asr-corpus.json")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)

    corpus = json.loads(args.manifest.read_text(encoding="utf-8"))
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    model = acquire(args.cache, MODEL)
    voices = acquire(args.cache, VOICES_FILE)
    session = ort.InferenceSession(str(model), options, providers=["CPUExecutionProvider"])
    kokoro = Kokoro.from_session(session, str(voices))
    phonemes = {lang: phonemizer(locale) for lang, (locale, _) in VOICES.items()}

    recordings = []
    for sample in corpus["stimuli"]:
        if sample.get("source"):
            continue
        lang = sample["lang"]
        _, voice = VOICES[lang]
        utterance = phonemes[lang](sample["transcript"])
        samples, _ = kokoro.create(utterance, voice, is_phonemes=True, trim=False)
        clip = args.output.resolve() / f"{sample['id']}.wav"
        clip.write_bytes(wav_file(pcm(samples)))
        recordings.append({**sample, "source": "kokoro", "path": str(clip)})

    corpus["stimuli"] = recordings + [sample for sample in corpus["stimuli"] if sample.get("source")]
    manifest = args.output / "manifest.json"
    manifest.write_text(json.dumps(corpus, indent=2) + "\n", encoding="utf-8")
    print(manifest)


if __name__ == "__main__":
    main()
