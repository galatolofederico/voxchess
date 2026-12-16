# Chess rules and Stockfish

The session owns a `ChessGame`. Its Chess.js board generates legal moves, validates strict UCI input, tracks castling and en passant, and supplies check and checkmate metadata. The separate UCI and SAN history supports engine replay, undo, and PGN export. Undo increments the revision so an earlier response cannot masquerade as a response for the reverted board.

`outcome()` reports checkmate, stalemate, insufficient material, threefold repetition, fifty-move, fivefold repetition, and seventy-five-move draws. Chess.js supplies the claimable repetition and fifty-move checks; VoxChess tracks position counts and the halfmove clock for the automatic fivefold and seventy-five-move rules. The session stops gameplay at a terminal outcome. Standard chess and custom FEN starting positions are supported. A custom FEN starts a fresh history.

The Stockfish bridge creates a classic dedicated Web Worker for the single-threaded light build and works without cross-origin isolation. Serve the pinned JavaScript and WASM together as `engines/stockfish.js` and `engines/stockfish.wasm` beneath the application base URL. Each search supplies the initial FEN plus the entire UCI move sequence, preserving repetition information. Queries share a queue. Engine strength uses Stockfish's estimated Elo limit (`UCI_LimitStrength` and `UCI_Elo`, 1320 to 3190). Below 1320, the engine plays at that native floor and mixes in uniformly random legal moves with a probability derived from the Elo gap (consistent with the Elo expected-score curve: 400 Elo is about 99% random moves). Cancelling an active search sends `stop` and terminates the worker, so the following search initializes a fresh worker. A worker error or timeout also closes that worker and rejects the affected request. The worker bridge verifies its response against the board's legal moves.

The unit suite covers chess rules and UCI lifecycle. The integration test runs the same Stockfish JavaScript and WASM package through its Node CLI and plays both sides of a game from the standard starting position until a terminal outcome.

```sh
npm test -- src/chess src/engine tests/integration/stockfish.test.ts
npm run typecheck
```

[Chess.js 1.4.0 API](https://jhlywa.github.io/chess.js/) · [Stockfish UCI protocol](https://github.com/official-stockfish/Stockfish/wiki/UCI-%26-Commands) · [Stockfish.js 17.1.0 release](https://github.com/nmrugg/stockfish.js/releases/tag/v17.1.0)
