#!/usr/bin/env python3
"""Generate a natural synthetic copy of the development ASR benchmark corpus."""

import argparse
import json
from pathlib import Path
import sys

import onnxruntime as ort
from kokoro_onnx import Kokoro

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from generate_audio import MODEL, VOICES, VOICES_FILE, acquire, pcm, phonemizer, wav_file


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
