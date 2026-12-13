import type { Color, Language, Piece } from "../contracts";
import type { OfflineSnapshot } from "../offline";
import type { GameSettings, SessionSnapshot, SessionState } from "../session";

const en = {
  setupTitle: "Play chess by voice",
  setupDescription:
    "Make moves on your own chessboard and hear Stockfish reply.",
  language: "Language",
  side: "Play as",
  white: "White",
  black: "Black",
  inputMode: "Input mode",
  difficulty: "Engine difficulty",
  responseTime: "Engine response time",
  volume: "Voice volume",
  spacing: "Pause between words",
  confirmMoves: "Confirm each player move",
  acknowledgeMoves: "Say ready after engine moves",
  start: "Start game",
  board: "Chessboard",
  newBoard: "Starting position",
  physical: "Physical board",
  showBoard: "Show board",
  showMove: "Show latest announcement",
  hideMove: "Hide latest announcement",
  repeat: "Repeat move",
  undo: "Undo",
  mute: "Mute microphone",
  unmute: "Unmute microphone",
  muted: "Microphone muted",
  push: "Push to talk",
  pushing: "Release to send",
  pushHint: "Hold the button or Space while you speak.",
  textCommand: "Text command",
  commandExample: "For example, pawn to e4",
  send: "Send",
  pgn: "Export PGN",
  history: "Move history",
  noMoves: "Moves appear here as you play.",
  latestTranscript: "Latest transcript",
  latestAnnouncement: "Latest announcement",
  setupLink: "Game setup",
  leavePrompt: "Leave this game and return to setup?",
  diagnostics: "Diagnostics",
  voiceModel: "Speech model",
  vad: "Voice activity detection",
  vadOn: "Listening for speech",
  vadOff: "Paused",
  meter: "Microphone level",
  backend: "Inference backend",
  backendName: "Whisper Tiny · CPU/WASM",
  recognitionMs: "Recognition",
  searchMs: "Engine search",
  playbackMs: "Audio playback",
  audioStartMs: "Time to first audio",
  responseMs: "Response after speech",
  resolutionMs: "Command resolution",
  vadMs: "Speech endpointing",
  events: "Recent events",
  voiceFailed: "Voice input is unavailable. You can play with text commands.",
  audioTool: "Audio playground",
  notices: "Third-party notices",
  download: "Download offline assets",
  retry: "Retry offline download",
  downloadProgress: "Offline assets downloaded",
  confirm: "Confirm",
  cancel: "Cancel",
  ready: "Ready",
  confirmCommand: "confirm",
  cancelCommand: "cancel",
  readyCommand: "ready",
  repeatCommand: "repeat",
  undoCommand: "undo",
};

const it: typeof en = {
  setupTitle: "Gioca a scacchi con la voce",
  setupDescription:
    "Muovi i pezzi sulla tua scacchiera e ascolta le risposte di Stockfish.",
  language: "Lingua",
  side: "Gioca con",
  white: "Bianco",
  black: "Nero",
  inputMode: "Modalità di input",
  difficulty: "Difficoltà del motore",
  responseTime: "Tempo di risposta del motore",
  volume: "Volume della voce",
  spacing: "Pausa tra le parole",
  confirmMoves: "Conferma ogni mossa del giocatore",
  acknowledgeMoves: "Dì pronto dopo le mosse del motore",
  start: "Inizia partita",
  board: "Scacchiera",
  newBoard: "Posizione iniziale",
  physical: "Scacchiera fisica",
  showBoard: "Mostra scacchiera",
  showMove: "Mostra l’ultimo annuncio",
  hideMove: "Nascondi l’ultimo annuncio",
  repeat: "Ripeti mossa",
  undo: "Annulla mossa",
  mute: "Disattiva microfono",
  unmute: "Attiva microfono",
  muted: "Microfono disattivato",
  push: "Premi per parlare",
  pushing: "Rilascia per inviare",
  pushHint: "Tieni premuto il pulsante o la barra spaziatrice mentre parli.",
  textCommand: "Comando testuale",
  commandExample: "Ad esempio, pedone in e4",
  send: "Invia",
  pgn: "Esporta PGN",
  history: "Cronologia mosse",
  noMoves: "Le mosse appariranno qui durante la partita.",
  latestTranscript: "Ultima trascrizione",
  latestAnnouncement: "Ultimo annuncio",
  setupLink: "Impostazioni partita",
  leavePrompt: "Vuoi lasciare la partita e tornare alle impostazioni?",
  diagnostics: "Diagnostica",
  voiceModel: "Modello vocale",
  vad: "Rilevamento della voce",
  vadOn: "In ascolto",
  vadOff: "In pausa",
  meter: "Livello del microfono",
  backend: "Motore di inferenza",
  backendName: "Whisper Tiny · CPU/WASM",
  recognitionMs: "Riconoscimento",
  searchMs: "Ricerca del motore",
  playbackMs: "Riproduzione audio",
  audioStartMs: "Tempo al primo audio",
  responseMs: "Risposta dopo il comando vocale",
  resolutionMs: "Risoluzione del comando",
  vadMs: "Rilevamento fine parlato",
  events: "Eventi recenti",
  voiceFailed:
    "L’input vocale non è disponibile. Puoi usare i comandi testuali.",
  audioTool: "Prova audio",
  notices: "Licenze di terze parti",
  download: "Scarica per l’uso offline",
  retry: "Riprova il download",
  downloadProgress: "Risorse offline scaricate",
  confirm: "Conferma",
  cancel: "Annulla",
  ready: "Pronto",
  confirmCommand: "conferma",
  cancelCommand: "annulla",
  readyCommand: "pronto",
  repeatCommand: "ripeti",
  undoCommand: "torna indietro",
};

export type Copy = typeof en;
export const copy = { en, it };

export const states: Record<Language, Record<SessionState, string>> = {
  en: {
    idle: "Ready to start",
    initializing: "Starting game",
    listening: "Listening",
    recognizing: "Recognizing speech",
    resolving: "Checking move",
    "awaiting-confirmation": "Awaiting confirmation",
    "awaiting-ready": "Say ready",
    "engine-thinking": "Stockfish is thinking",
    speaking: "Announcing",
    error: "Game interrupted",
    "game-over": "Game over",
  },
  it: {
    idle: "Pronto per iniziare",
    initializing: "Avvio della partita",
    listening: "In ascolto",
    recognizing: "Riconoscimento vocale",
    resolving: "Verifica della mossa",
    "awaiting-confirmation": "In attesa di conferma",
    "awaiting-ready": "Dì pronto",
    "engine-thinking": "Stockfish sta pensando",
    speaking: "Annuncio in corso",
    error: "Partita interrotta",
    "game-over": "Partita terminata",
  },
};

export const modes: Record<
  Language,
  Record<GameSettings["inputMode"], string>
> = {
  en: {
    "hands-free": "Hands-free",
    "push-to-talk": "Push-to-talk",
    text: "Text only",
  },
  it: {
    "hands-free": "Vivavoce",
    "push-to-talk": "Premi per parlare",
    text: "Solo testo",
  },
};

export const offlineText: Record<
  Language,
  Record<OfflineSnapshot["state"], string>
> = {
  en: {
    checking: "Checking offline assets",
    shell: "App shell cached",
    downloading: "Downloading offline assets",
    ready: "Offline ready",
    unavailable: "Offline download unavailable",
    error: "Offline download interrupted",
  },
  it: {
    checking: "Controllo delle risorse offline",
    shell: "Interfaccia disponibile offline",
    downloading: "Download delle risorse offline",
    ready: "Pronto per l’uso offline",
    unavailable: "Download offline non disponibile",
    error: "Download offline interrotto",
  },
};

export const modelStatus: Record<
  Language,
  Record<SessionSnapshot["voice"], string>
> = {
  en: {
    disabled: "Disabled",
    loading: "Loading",
    ready: "Ready",
    failed: "Unavailable",
  },
  it: {
    disabled: "Disattivato",
    loading: "Caricamento",
    ready: "Pronto",
    failed: "Non disponibile",
  },
};

export const pieces: Record<Language, Record<Piece, string>> = {
  en: { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" },
  it: {
    p: "pedone",
    n: "cavallo",
    b: "alfiere",
    r: "torre",
    q: "donna",
    k: "re",
  },
};

export function turnText(language: Language, turn: Color): string {
  if (language === "it")
    return turn === "w" ? "Tocca al Bianco" : "Tocca al Nero";
  return turn === "w" ? "White to move" : "Black to move";
}
