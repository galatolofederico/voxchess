# Voice commands

Choose English or Italiano in game setup. The selected language applies to recognition, command parsing and announcements. Spoken and typed commands use the same move rules.

| Action                        | English                            | Italiano                          |
| ----------------------------- | ---------------------------------- | --------------------------------- |
| Move to a square              | E four                             | E quattro                         |
| Move a piece                  | Knight to F three                  | Cavallo in effe tre               |
| Specify both squares          | Knight from G one to F three       | Cavallo da gi uno a effe tre      |
| Specify an origin file        | Knight from B to D two             | Cavallo da bi a di due            |
| Capture                       | Bishop takes C six                 | Alfiere prende ci sei             |
| Castle                        | Castle kingside / castle queenside | Arrocco corto / arrocco lungo     |
| Promote                       | Pawn to A eight promotes to queen  | Pedone in A otto promuove a donna |
| Repeat the last engine move   | Repeat                             | Ripeti                            |
| Undo a turn                   | Undo                               | Annulla mossa                     |
| Acknowledge the physical move | Ready                              | Pronto / pronta                   |
| Approve a pending action      | Confirm                            | Conferma                          |
| Cancel a pending action       | Cancel                             | Annulla                           |
| Start over                    | New game                           | Nuova partita                     |
| Resign                        | Resign                             | Abbandona                         |
| Hear command help             | Help                               | Aiuto                             |

Typed coordinates accept uppercase, spaces and UCI, such as `e4`, `e2 e4` or `e2e4`. Append the UCI promotion letter for a typed promotion, such as `a7a8n`. For spoken coordinates, you can use letter names or phonetic alternatives such as Echo Two and Domodossola Due. An origin rank can also be specified, for example “rook from six to A four.”

The command resolver matches a complete utterance and filters the current legal moves by each stated constraint. For multiple matching origins, restate the complete move with its origin and destination. For a promotion, restate the move with the desired piece. A two-square command with only whitespace between the coordinates means origin followed by destination. Give each move as its own utterance.

Recognition may still produce the text of a different valid move when acoustically confusable words are spoken. Enable move confirmation to hear each proposed move before execution.

Run parser tests with `npm test -- src/commands`.
