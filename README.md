# MoonChess

A chess learning and coaching platform where students keep improving between lessons.
Players learn with Pip through short missions, puzzles and friendly bots. Coaches teach
live classes on video, and every lesson turns into practice and a weekly update for parents.

The whole site is static HTML, CSS and JavaScript: no build step and no server code.

## Features

**For players**
- Training missions from "how does a knight move?" to checkmate patterns
- Daily puzzle and a set of checkmate puzzles
- Three bots (Sleepy, Cadet, Captain) or two players on one device
- Mistake Deck: mistakes from your own games come back as puzzles on a spaced-repetition schedule
- Lesson Replays you can scrub, pause and play from
- Voice-note homework from your coach
- Ranks, badges, board themes and a skill map

**For coaches**
- Classroom board with Demonstrate / Guided / Free move permissions
- Arrows, highlights and a fading laser pointer
- Think First (students mark candidate moves before moving) and Class Poll with a heatmap
- Engine hidden from students until the coach reveals it
- Lesson recording with captions, chapters and voice
- Live video classes for up to 12 students with a 6-letter class code (WebRTC through PeerJS); video
  quality steps down automatically as the class grows, so voice and the board stay smooth. The coach can mute one
  student or the whole class (students who join later, or rejoin, stay muted until the coach unmutes them)
- Load positions from FEN, PGN, or a picture / PDF of a diagram, together with the moves printed on the page
  (the game that led to the diagram, or the moves that follow it)
- Homework inbox, Parent Pulse (weekly summary for WhatsApp or email) and a class schedule

**Public site**: home, for players, for coaches, academies, parents, pricing, free tools
(scoresheet to PGN, picture to position, puzzle of the day) and teaching guides.

## Run it locally

Any static file server works. From this folder:

```
python -m http.server 8000
```

Then open http://localhost:8000. Opening `index.html` straight from disk mostly works too,
but the bot worker and live video need the page served over http(s).

## Publish with GitHub Pages

In the repository on GitHub: Settings → Pages → Source: "Deploy from a branch" →
branch `main`, folder `/ (root)`. The site appears at `https://<your-username>.github.io/<repo-name>/`.
Live video needs https, which GitHub Pages provides.

## Live video

Video goes directly between browsers. The free PeerJS cloud server only introduces them.
For dependable classes, run your own PeerServer and set
`window.MC_PEER = { host, port, path, secure }` before `js/live.js` loads (see the top of that file).

## Data

Progress, replays, homework and settings are stored in the browser (localStorage and IndexedDB).
Nothing is sent to a server, except live-video connections between class members.

## Reading moves from a picture or PDF

In Classroom → Teach → "Load a position or game", MoonChess reads the diagram and the moves printed
on the same page. PDFs with real text are read from their text layer. Photos and scanned PDFs are read
with Tesseract.js, which runs in the browser: the first time, it downloads its reader and English text
model (about 5 MB, from jsDelivr); the picture itself is never uploaded.

The main line is found by its move numbers, variations in brackets and commentary are skipped, and every
move is checked for legality. Words the OCR smudged ("€5", "6.04", "Of6") are worked out from the legal
moves that look closest and fit the moves after them; these are listed so the coach can check them.
ChessBase opening-table printouts (a main line, a grid of numbered lines with ". . ." for repeated moves,
and footnotes on the following pages) are read as a table: every line and every footnote becomes its own
line, the board is set from the main line, and the coach can switch lines in the classroom. The
variations inside the notes (in [ ] and ( ), and alternatives after ";") are read too, nested as deep as
they go, with the commentary and marks (!?, ±, N). Every page of the PDF is read, and parts of a note that
go back to an earlier point (after a reference game, say) are placed where their moves fit. The classroom
then shows the whole tree in the move list, like a book: click any move to go there, ▶ plays on along
that branch. The whole printout can also be downloaded as one PGN, and a pasted PGN with variations is
shown the same way.
When the moves lead from the start of the game to the diagram, they also correct any diagram squares
the picture reader got wrong. Printed letter notation (Nf3) works; figurine fonts in photos and
handwritten scoresheets do not yet.

## Third-party components

| Component | Where | Licence |
|---|---|---|
| PeerJS 1.5.5 | `js/vendor/peerjs.min.js` | MIT (`js/vendor/PEERJS-LICENSE.txt`) |
| PDF.js 3.11.174 | `js/vendor/pdfjs/` | Apache-2.0 (`js/vendor/pdfjs/LICENSE.txt`) |
| Tesseract.js 5.1.1 | loaded from cdn.jsdelivr.net the first time moves are read from a photo | Apache-2.0 |
| Cburnett chess pieces | `img/pieces/` | BSD, by Colin M.L. Burnett (`img/pieces/LICENSE.txt`) |
| Google Fonts (Orbitron, Exo 2, Nunito, Noto Sans Symbols 2) | loaded from fonts.googleapis.com | SIL Open Font License |

The piece outlines were thinned and the white pieces' outline colour changed for MoonChess.

Note: PDF.js 3.11 has a known security issue with crafted PDF fonts (fixed in 4.2.67).
MoonChess opens PDFs with `isEvalSupported: false`, which avoids it, but upgrading PDF.js is recommended.
