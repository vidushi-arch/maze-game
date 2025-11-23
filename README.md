# Maze — Cat to Yarn (HTML5, Vanilla JS)

A mobile-first, single-page maze game. Player draws a path (tap/drag) or uses arrow keys to navigate a cat from the Start to the Yarn ball. Includes multiple difficulties, hint, undo, local leaderboard, accessibility announcements, and theme tokens.

## Files
- `index.html` - single-page app
- `styles.css` - theme variables and responsive layout
- `app.js` - game logic, rendering, interaction
- `tests/test_maze.html` - small test runner for maze generation & path validation

## Visual reference
This project used the provided reference image at:
`/mnt/data/maze_page.jpg`
The image is included in the markup as `.ref-layout` (low-opacity background) to match layout and mood. Replace or remove as desired.

## How to run (locally)
This is a static site. You can serve it with any static server:

Simple Python 3:

```
python -m http.server 8000
# open http://localhost:8000
```

Or open `index.html` directly in modern browsers (Chrome/Edge/Firefox/Safari). For best results serve via a local server.

## Embedding
You can embed via `<iframe src="https://yourdomain/maze/index.html" width="400" height="700"></iframe>`.

## Accessibility
- `aria-live` announcements for major events.
- Keyboard navigation: Arrow keys to move, Enter to finalize, Escape to cancel.
- `prefers-reduced-motion` respected in animations.

## Customization
- Change colors & tokens in `:root` of `styles.css`.
- Replace Start/End SVG: edit inline SVG in `index.html` inside `#start-svg` and `#end-svg`.
- Provide your own SVG maze: the engine renders a grid. To use an SVG instead, modify `renderMazeSVG()` to load the SVG and make individual regions clickable (regions should have `data-r`/`data-c` attributes or unique IDs).

## Maze engine
- Procedural generator: randomized DFS/backtracker with randomized wall removal to control complexity.
- Path validation: `validatePathSequence(seq)` ensures continuity and in-bounds open tiles.
- BFS for hints/validation.

## Storage & events
- LocalStorage keys:
  - `maze_diff` - last difficulty
  - `maze_sound` - sound on/off
  - `maze_best_<difficulty>` - best time JSON

Events hooks (you can instrument): `game_start`, `level_selected`, `hint_used`, `game_won`, `time_spent`. (Currently, events are internal; to integrate analytics, call a wrapper function `emitEvent(name, payload)` in `app.js`.)

## Tests
Open `tests/test_maze.html` in browser. It runs simple tests for:
- Maze generation returns grid
- Path validator accepts valid path and rejects invalid ones

## Performance & notes
- Maze generation runs asynchronously and regenerates if start/end disconnected.
- Rendering uses SVG scaled via viewBox for crisp visuals.
- Primary input is drag/tap; keyboard is fallback/alt.
- Sounds are micro-beeps via WebAudio (no external assets), togglable.
- To further optimize binary size / bundle: minify `app.js` and split heavy work into a Web Worker (recommended for very large mazes).

## License
MIT — adapt & use freely.
