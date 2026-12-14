#!/usr/bin/env python3
"""Build the VoxChess speech assets with the ElevenLabs text-to-speech API.

Speech models can mispronounce or add speech after short inputs, so every take
is checked with a Whisper server (whisper.cpp, OpenAI-style
/v1/audio/transcriptions) before it is kept:

1. The transcript must say the expected letters, numbers or words. When the
   expected words are followed by extra speech, the take is cut at a pause
   right after them and the cut clip is transcribed again.
2. It may not contain more separate bursts of speech than the text has parts.
3. Its length, in milliseconds per syllable plus one, must be in line with
   the other clips of its group: all squares, file names, rank names or phrases.

Takes are generated with per-clip seeds until one passes. The passing take
closest to its group's typical speaking rate is kept. Clips without a passing
take keep their best take and are listed for review. The output is committed
to the repository; builds only verify it (--verify).
"""

import argparse
import difflib
import hashlib
import io
import json
import os
from pathlib import Path
import re
import tempfile
import unicodedata
import urllib.error
import urllib.request
import uuid
import wave
import zlib

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
VOCABULARY = ROOT / "src/speech/output/vocabulary.json"
FILES = "abcdefgh"
RANKS = "12345678"
SAMPLE_RATE = 24000


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def vocabulary():
    return json.loads(VOCABULARY.read_text(encoding="utf-8"))


def token_names(entries):
    return (
        list(entries["phrases"])
        + [f"file_{file}" for file in FILES]
        + [f"rank_{rank}" for rank in RANKS]
        + [f"{file}{rank}" for file in FILES for rank in RANKS]
    )


def pcm(samples):
    samples = np.asarray(samples, dtype=np.float64).reshape(-1).copy()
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


MODEL = "eleven_multilingual_v2"
# language: (ElevenLabs language code, voice ID, voice name)
VOICES = {
    "en": ("en", "JBFqnCBsd6RMkjVDRZzb", "George"),
    "it": ("it", "W71zT1VwIFFx3mMGH2uZ", "MarcoTrox"),
}
VOWELS = {"en": "aeiouy", "it": "aeiou"}
# Squares try the natural form first, then "B, sei" with a short pause, which
# the model pronounces more reliably.
FALLBACK_AFTER = 3
OUTLIER_Z = 3.5
RATIO_RANGE = (0.6, 1.6)
# Bursts of speech separated by at least this much near-silence count apart.
BURST_GAP_MS = 250
BURST_FLOOR_DB = -40
# A cut after the expected words must land on a frame at least this quiet.
CUT_FLOOR_DB = -35
# Pauses inside a square ("B, sei") are shortened to this length.
SQUARE_PAUSE_MS = 120

NUMBERS = {
    "en": ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight"],
    "it": ["zero", "uno", "due", "tre", "quattro", "cinque", "sei", "sette", "otto"],
}
# How Whisper may write each chess file letter, besides the letter itself.
LETTERS = {
    "en": {
        "a": {"ay", "eh", "hey", "aye"}, "b": {"bee", "be"}, "c": {"see", "sea"},
        "d": {"dee", "de"}, "e": {"ee"}, "f": {"eff", "ef"}, "g": {"gee", "jee"},
        "h": {"aitch", "age"},
    },
    "it": {
        "a": {"ah"}, "b": {"bi", "be"}, "c": {"ci"}, "d": {"di", "de"},
        "e": {"eh"}, "f": {"effe", "ef", "eff"}, "g": {"gi"}, "h": {"acca"},
    },
}


def plain(text):
    text = unicodedata.normalize("NFKD", text.lower().replace("’", "'"))
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.findall(r"[a-z0-9]+", text)


def symbols(language, text):
    """Reduce a transcript to chess symbols such as ['b', '1']."""
    names = {name: letter for letter, alts in LETTERS[language].items() for name in alts}
    numbers = {word: str(i) for i, word in enumerate(NUMBERS[language])}
    result = []
    for word in plain(text):
        for part in re.findall(r"[a-z]+|[0-9]", word):
            if part in numbers:
                result.append(numbers[part])
            elif part.isdigit() or (len(part) == 1 and part in FILES):
                result.append(part)
            elif part in names:
                result.append(names[part])
            else:
                result.append(f"?{part}")
    return result


def similarity(language, expected, heard):
    """Character similarity of two texts, 0 when the transcript has extra words."""
    numbers = NUMBERS[language]
    expected = plain(expected)
    got = [numbers[int(w)] if w.isdigit() and int(w) < len(numbers) else w for w in plain(heard)]
    if not got or len(got) > len(expected) + 1:
        return 0.0
    return difflib.SequenceMatcher(None, " ".join(expected), " ".join(got)).ratio()


def transcript_ok(language, group, token, text, heard):
    if group == "square":
        return symbols(language, heard) == [token[0], token[1]]
    if group in ("file", "rank"):
        return symbols(language, heard) == [token[-1]]
    return similarity(language, text, heard) >= (0.85 if len(plain(text)) > 2 else 0.75)


def allowed_bursts(group, text):
    if group in ("file", "rank"):
        return 1
    if group == "square":
        return 2
    return len(re.findall(r"[.,?!;:]+(?=\s)|$", text.strip())) + 1


def length_units(language, text):
    """Syllables plus one, so single-syllable words are not over-penalized."""
    return syllables(language, text) + 1


def syllables(language, text):
    count = 0
    for word in plain(text):
        n = len(re.findall(f"[{VOWELS[language]}]+", word))
        if language == "en" and word.endswith("e") and n > 1 and not word.endswith("le"):
            n -= 1
        count += max(1, n)
    return max(1, count)


def seed_for(language, token, attempt):
    return zlib.crc32(f"{language}/{token}/{attempt}".encode()) & 0x7FFFFFFF


def to_wav(samples):
    pcm16 = np.round(np.clip(samples, -1, 1) * 32767).astype("<i2")
    return wav_file(pcm16)


class ElevenLabs:
    """Text-to-speech client that stops before spending more than a budget."""

    def __init__(self, key, budget):
        self.key, self.budget, self.used = key, budget, 0

    def __call__(self, language, text, seed):
        if self.used + len(text) > self.budget:
            raise SystemExit(f"Character budget of {self.budget} reached; rerun with a larger --budget")
        code, voice, _ = VOICES[language]
        body = json.dumps({
            "text": text, "model_id": MODEL, "language_code": code, "seed": seed,
        }).encode()
        request = urllib.request.Request(
            f"https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=pcm_{SAMPLE_RATE}",
            data=body, headers={"xi-api-key": self.key, "content-type": "application/json"},
        )
        self.used += len(text)
        try:
            with urllib.request.urlopen(request, timeout=300) as response:
                data = response.read()
        except urllib.error.HTTPError as error:
            raise RuntimeError(f"{error.code}: {error.read().decode(errors='replace')}") from error
        samples = np.frombuffer(data, "<i2").astype(np.float64) / 32768
        if not samples.size or not np.abs(samples).max():
            raise ValueError("Silent audio")
        return samples


class Whisper:
    def __init__(self, server):
        self.url = f"{server}/v1/audio/transcriptions"

    def __call__(self, samples, language):
        """Return (text, words) where words are (text, start, end) in seconds."""
        boundary = uuid.uuid4().hex
        fields = {"response_format": "verbose_json", "language": language,
                  "temperature": "0", "timestamp_granularities[]": "word"}
        body = b"".join(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
            for k, v in fields.items()
        )
        body += (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
                 f'filename="clip.wav"\r\nContent-Type: audio/wav\r\n\r\n').encode()
        body += to_wav(samples) + f"\r\n--{boundary}--\r\n".encode()
        request = urllib.request.Request(
            self.url, data=body,
            headers={"content-type": f"multipart/form-data; boundary={boundary}"},
        )
        with urllib.request.urlopen(request, timeout=300) as response:
            result = json.load(response)
        words = []
        for segment in result.get("segments", []):
            for word in segment.get("words", []):
                text = word["word"]
                if words and not text.startswith(" ") and plain(text):
                    previous = words[-1]
                    words[-1] = (previous[0] + text, previous[1], word["end"])
                elif plain(text):
                    words.append((text.strip(), word["start"], word["end"]))
        return " ".join(result.get("text", "").split()), words


def frame_energy(samples, window):
    count = len(samples) // window
    return np.sqrt(np.mean(samples[:count * window].reshape(count, window) ** 2, axis=1))


def bursts(samples):
    energy = frame_energy(samples, SAMPLE_RATE // 100)
    if not energy.size:
        return 0
    loud = energy > energy.max() * 10 ** (BURST_FLOOR_DB / 20)
    total, quiet, started = 0, 0, False
    for flag in loud:
        if flag:
            if not started or quiet >= BURST_GAP_MS // 10:
                total += 1
            started, quiet = True, 0
        else:
            quiet += 1
    return total


def quiet_cut(samples, start, end):
    """Index of the quietest 10 ms frame in [start, end] seconds, if it is a pause."""
    window = SAMPLE_RATE // 100
    energy = frame_energy(samples, window)
    first = max(0, int(start * 100))
    last = min(len(energy), int(end * 100) + 1)
    if first >= last:
        return None
    index = first + int(np.argmin(energy[first:last]))
    if energy[index] > energy.max() * 10 ** (CUT_FLOOR_DB / 20):
        return None
    return index * window + window // 2


def shorten_pauses(samples, longest_ms):
    """Shorten internal near-silent runs to at most longest_ms."""
    window = SAMPLE_RATE // 100
    energy = frame_energy(samples, window)
    if not energy.size:
        return samples
    quiet = energy < energy.max() * 10 ** (BURST_FLOOR_DB / 20)
    loud = np.flatnonzero(~quiet)
    keep = longest_ms // 10
    pieces, position = [], 0
    index = loud[0]
    while index < loud[-1]:
        if quiet[index]:
            end = index
            while quiet[end]:
                end += 1
            if end - index > keep:
                # Keep half the allowed pause on each side of the removed part.
                cut_start = (index + keep // 2) * window
                cut_end = (end - (keep - keep // 2)) * window
                pieces.append(samples[position:cut_start])
                position = cut_end
            index = end
        else:
            index += 1
    pieces.append(samples[position:])
    return np.concatenate(pieces)


class Kept:
    """A clip already in the output, kept as is when only some tokens are rebuilt."""

    def __init__(self, language, group, text, path, seed):
        with wave.open(str(path), "rb") as file:
            self.samples = np.frombuffer(file.readframes(file.getnframes()), "<i2")
        self.group, self.spoken, self.seed = group, text, seed
        self.heard, self.cut, self.reasons, self.passed = None, False, [], True
        self.duration_ms = len(self.samples) * 1000 / SAMPLE_RATE
        self.rate = self.duration_ms / length_units(language, text)
        self.bursts = bursts(self.samples.astype(np.float64) / 32768)


class Take:
    def __init__(self, builder, token, attempt):
        language = builder.language
        group, text, spoken = builder.items[token]
        spoken = spoken[min(attempt // FALLBACK_AFTER, len(spoken) - 1)]
        self.spoken = spoken
        self.seed = seed_for(language, token, attempt)
        self.group = group
        self.cut = False
        raw = builder.tts(language, spoken, self.seed)
        audio, self.heard, self.reasons = raw, None, []
        if builder.asr:
            ok = lambda heard: transcript_ok(language, group, token, text, heard)
            self.heard, words = builder.asr(raw, language)
            if not ok(self.heard):
                audio = self.trim_extra(builder.asr, raw, words, ok, language, group, text)
        if group == "square":
            audio = shorten_pauses(audio, SQUARE_PAUSE_MS)
        self.samples = pcm(audio)
        self.duration_ms = len(self.samples) * 1000 / SAMPLE_RATE
        self.rate = self.duration_ms / length_units(language, text)
        self.bursts = bursts(self.samples.astype(np.float64) / 32768)
        if self.bursts > allowed_bursts(group, text):
            self.reasons.append(f"{self.bursts} bursts")

    def trim_extra(self, asr, raw, words, ok, language, group, text):
        """Cut extra speech after the expected words, then check the cut clip."""
        prefixes = [i for i in range(1, len(words)) if ok(" ".join(w for w, _, _ in words[:i]))]
        if group == "phrase" and prefixes:
            # Prefer the prefix that best matches the whole phrase.
            prefixes.sort(key=lambda i: -similarity(language, text, " ".join(w for w, _, _ in words[:i])))
        for count in prefixes[:2]:
            end = words[count - 1][2]
            following = words[count][1]
            cut = quiet_cut(raw, end - 0.06, max(end + 0.04, following + 0.08))
            if cut is None:
                continue
            heard, _ = asr(raw[:cut], language)
            if ok(heard):
                self.cut = True
                self.heard = f"{heard} [cut from {self.heard!r}]"
                return raw[:cut]
        self.reasons.append(f"heard {self.heard!r}")
        return raw

    @property
    def passed(self):
        return not self.reasons


def group_stats(takes):
    stats = {}
    for group in {take.group for take in takes.values()}:
        rates = np.array([t.rate for t in takes.values() if t.group == group and t.passed]
                         or [t.rate for t in takes.values() if t.group == group])
        median = float(np.median(rates))
        mad = float(np.median(np.abs(rates - median))) * 1.4826 or median * 0.05
        stats[group] = (median, mad)
    return stats


def length_problems(take, stats):
    median, mad = stats[take.group]
    z = (take.rate - median) / mad
    ratio = take.rate / median
    found = []
    if abs(z) > OUTLIER_Z:
        found.append(f"z={z:+.1f}")
    if not RATIO_RANGE[0] <= ratio <= RATIO_RANGE[1]:
        found.append(f"ratio={ratio:.2f}")
    return found


def score(take, stats):
    """Sort key: passing, in-range takes first, then uncut, then closest to median."""
    median, mad = stats[take.group]
    return (not take.passed, bool(length_problems(take, stats)), take.cut,
            abs(take.rate - median) / mad)


class Builder:
    def __init__(self, language, entries, tts, asr, seed_offset=0):
        self.language, self.tts, self.asr = language, tts, asr
        ranks = dict(zip(RANKS, entries["ranks"]))
        # Capital letters: the model reads "C" as the letter but "ci" as "si".
        # A capital first letter makes short words like "Da" far more reliable.
        # Each item is (group, expected text, spoken forms to try in order).
        # Italian squares spell the letter names ("gi uno"); the model reads a
        # bare "G" with an English or German sound. English uses the letter.
        letters = dict(zip(FILES, entries["files"] if language == "it" else FILES.upper()))
        self.items = {t: ("phrase", text, (text,)) for t, text in entries["phrases"].items()}
        self.items.update({f"file_{f}": ("file", name, (name,)) for f, name in letters.items()})
        self.items.update({f"rank_{r}": ("rank", word, (word,)) for r, word in ranks.items()})
        self.items.update({
            f"{f}{r}": ("square", f"{letters[f]} {ranks[r]}",
                        (f"{letters[f]} {ranks[r]}", f"{letters[f]}, {ranks[r]}"))
            for f in FILES for r in RANKS
        })
        if language == "en":
            # "A one" is read with the article "a"; "A1" gets the letter name.
            for r in RANKS:
                self.items[f"a{r}"] = ("square", f"A {ranks[r]}", (f"A{r}",))
        self.attempts = {token: seed_offset for token in self.items}
        self.rebuild = None
        self.candidates = {token: [] for token in self.items}

    def take(self, token):
        for _ in range(5):
            attempt = self.attempts[token]
            self.attempts[token] += 1
            try:
                take = Take(self, token, attempt)
            except (RuntimeError, ValueError) as error:
                print(f"  {token}: seed {seed_for(self.language, token, attempt)} failed: {error}",
                      flush=True)
                continue
            self.candidates[token].append(take)
            return take
        raise RuntimeError(f"No audio for {self.language}/{token}")

    def keep_existing(self, directory, rebuild):
        """Load every clip except those in rebuild from a previous run."""
        manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
        for token, (group, text, _) in self.items.items():
            if token not in rebuild:
                clip = manifest["clips"][token]
                self.candidates[token] = [
                    Kept(self.language, group, text, directory / clip["path"], clip.get("seed"))
                ]
        self.rebuild = rebuild

    def first_pass(self, max_attempts):
        for index, token in enumerate(self.items, 1):
            if self.rebuild is not None and token not in self.rebuild:
                continue
            while len(self.candidates[token]) < max_attempts:
                take = self.take(token)
                if take.passed:
                    break
            tries = len(self.candidates[token])
            status = ("ok, cut" if take.cut else "ok") if take.passed else "NO PASSING TAKE"
            print(f"{self.language} {index:3}/{len(self.items)} {token:17} {tries:2} takes {status}"
                  + ("" if take.passed else f" ({'; '.join(take.reasons)})"), flush=True)

    def chosen(self, stats=None):
        stats = stats or group_stats({t: c[-1] for t, c in self.candidates.items()})
        return {t: min(c, key=lambda take: score(take, stats)) for t, c in self.candidates.items()}

    def length_passes(self, rounds, max_attempts):
        for round_number in range(1, rounds + 1):
            chosen = self.chosen()
            stats = group_stats(chosen)
            flagged = {t: p for t, take in chosen.items() if (p := length_problems(take, stats))
                       and (self.rebuild is None or t in self.rebuild)}
            if not flagged:
                return
            print(f"{self.language}: length round {round_number}: {len(flagged)} outliers", flush=True)
            for token, reasons in flagged.items():
                before = chosen[token]
                for _ in range(4):
                    if len(self.candidates[token]) >= max_attempts:
                        break
                    take = self.take(token)
                    if take.passed and not length_problems(take, stats):
                        break
                after = min(self.candidates[token], key=lambda take: score(take, stats))
                fixed = after.passed and not length_problems(after, stats)
                print(f"  {token:17} {self.items[token][1]!r}: {', '.join(reasons)}"
                      f" ({before.duration_ms:.0f} ms) -> {after.duration_ms:.0f} ms"
                      f"{'' if fixed else ' still flagged'}", flush=True)


def build_language(language, entries, args, asr, report):
    builder = Builder(language, entries, args.tts, asr, args.seed_offset)
    if args.tokens:
        builder.keep_existing(args.output / language, set(args.tokens))
    builder.first_pass(args.max_attempts)
    builder.length_passes(args.length_rounds, args.max_attempts * 2)
    chosen = builder.chosen()
    stats = group_stats(chosen)

    directory = args.output / language
    directory.mkdir(parents=True, exist_ok=True)
    clips, review = {}, []
    for token, take in chosen.items():
        group, text, spoken = builder.items[token]
        flags = take.reasons + length_problems(take, stats)
        if flags:
            review.append((token, text, flags))
        data = wav_file(take.samples)
        if builder.rebuild is None or token in builder.rebuild:
            atomic_write(directory / f"{token}.wav", data)
        clips[token] = {
            "path": f"{token}.wav",
            "durationMs": round(take.duration_ms, 3),
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "seed": take.seed,
        }
        report.append({
            "language": language, "token": token, "group": group, "text": take.spoken,
            "heard": take.heard, "cut": take.cut, "durationMs": round(take.duration_ms),
            "msPerUnit": round(take.rate, 1), "bursts": take.bursts,
            "takes": len(builder.candidates[token]), "seed": take.seed, "flags": flags,
        })
    manifest = {
        "version": 1, "language": language, "voice": VOICES[language][2],
        "sampleRate": SAMPLE_RATE, "clips": clips,
    }
    atomic_write(
        directory / "manifest.json",
        (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode(),
    )
    for group, (median, mad) in sorted(stats.items()):
        print(f"{language}: {group:7} median {median:.0f} ms per syllable+1 (MAD {mad:.0f})")
    total = sum(len(c) for c in builder.candidates.values())
    cut = sum(take.cut for take in chosen.values())
    print(f"Generated {len(clips)} {language} clips with {VOICES[language][2]} "
          f"from {total} takes ({cut} cut after the expected words)")
    if review:
        print(f"{language}: {len(review)} clips need review:")
        for token, text, flags in review:
            print(f"  {token:17} {text!r}: {'; '.join(flags)}")


def verify(output):
    for language, entries in vocabulary().items():
        directory = output / language
        manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
        if (
            manifest["version"] != 1
            or manifest["language"] != language
            or manifest["voice"] != VOICES[language][2]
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
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--asr-server", default="http://localhost:5010",
                        help="whisper.cpp server for the transcript check.")
    parser.add_argument("--no-asr", action="store_true", help="Skip the transcript check.")
    parser.add_argument("--output", type=Path, default=ROOT / "public/audio")
    parser.add_argument("--language", choices=sorted(VOICES), action="append")
    parser.add_argument("--tokens", nargs="+", metavar="TOKEN",
                        help="Regenerate only these clips, such as a1 file_a, and keep the rest.")
    parser.add_argument("--seed-offset", type=int, default=0,
                        help="Start seeds elsewhere to get different takes of the same clips.")
    parser.add_argument("--budget", type=int, default=6000,
                        help="Most characters to send to ElevenLabs in this run.")
    parser.add_argument("--max-attempts", type=int, default=6,
                        help="Takes per clip in the first pass.")
    parser.add_argument("--length-rounds", type=int, default=3)
    parser.add_argument("--report", type=Path, help="Write per-clip details as JSON.")
    parser.add_argument("--verify", action="store_true",
                        help="Only verify the committed clips; needs no server.")
    args = parser.parse_args()
    if args.verify:
        verify(args.output)
        return
    key = os.environ.get("ELEVENLABS_API_KEY")
    if not key:
        raise SystemExit("Set ELEVENLABS_API_KEY")
    args.tts = ElevenLabs(key, args.budget)
    asr = None if args.no_asr else Whisper(args.asr_server.rstrip("/"))
    report = []
    for language, entries in vocabulary().items():
        if not args.language or language in args.language:
            build_language(language, entries, args, asr, report)
    if not args.language:
        verify(args.output)
    print(f"Sent {args.tts.used} characters to ElevenLabs")
    if args.report:
        args.report.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n",
                               encoding="utf-8")


if __name__ == "__main__":
    main()
