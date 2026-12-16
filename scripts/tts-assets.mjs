// Pinned sanoTTS runtime and voice assets. The runtime files come from the
// sanotts-web npm package; voice weights are fetched from the upstream
// repository at a fixed revision. See docs/speech-audio.md.

export const ttsRevision = "f6530fa957464dcf6960479fa1ab383f5c041f5d";
export const ttsPackage = "sanotts-web@0.4.0";

export const ttsRuntime = {
  "snt_g2p.js":
    "3a4ada6f01bb2110e921d4920c2b8b48311d171c8ee891af7a53907556334b06",
  "snt_g2p.wasm":
    "abc3af633f3822bf211116435fed97c8f716b1c5a3f33c7c2745256ebf6c58e3",
  "snt_g2p.data":
    "8cc5ae7eab5e73b8ae5a2a4b7f7a4fef9786058733ce4ebccbcdbb67688ff2f3",
  "snt_voice.js":
    "73745db50516d6052802994a02dd8d0e3e27fcd26efa8cbe7e849d7ee5634266",
  "snt_voice.wasm":
    "cdcfa5bf3ec162797d8556be7b90ce334f88666141956a1650846bdff9517d1c",
};

export const ttsVoices = {
  amy: {
    "meta.json":
      "bb890f7169bf9446f839c73afd50801e729ce6e6c9bcce4f92b69b83ed9b81d1",
    "front_f32.bin":
      "9bc304dd1db30b17a2efb751795137c6d26f25aaf9c96f05bc1dec7c86e0ce23",
    "dec_f32.bin":
      "f520bcbf278607343e68170a06619a465a333d2d67476c6823d130e91580281b",
  },
  italian: {
    "meta.json":
      "ad3bb132613479effe2073ee1d92b0c116f8d1071340055780e7f3a373e1a04e",
    "front_f16.bin":
      "e8ef946cceb2f876979e0342296d3038cca99da360b66ddbddafe11af9ecd17d",
    "dec_f16.bin":
      "0251b714088cf0fdd472ca73c204cc7362494398e866a3a94449c2726429569b",
  },
};

export const ttsLanguageVoices = {
  en: "amy",
  it: "italian",
};

export const ttsAssets = {
  ...Object.fromEntries(
    Object.entries(ttsRuntime).map(([name, hash]) => [
      `runtime/tts/${name}`,
      hash,
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(ttsVoices).flatMap(([voice, files]) =>
      Object.entries(files).map(([name, hash]) => [
        `runtime/tts/voices/${voice}/${name}`,
        hash,
      ]),
    ),
  ),
};

export const ttsAssetPaths = Object.keys(ttsAssets);
