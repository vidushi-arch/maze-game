/* app.js
   Vanilla JS mobile-first maze game
   - Drag/tap to draw primary on-touch path
   - Arrow keys for stepwise movement
   - Multiple difficulties, hint, undo, localStorage leaderboard
   - Accessible announcements
*/

/* -------------------------
   Config & design tokens
   ------------------------- */
const CONFIG = {
  cols: 15, rows: 15,               // default grid size (will scale per difficulty)
  tileSize: 36,                    // base size in SVG units (we use viewBox scaling)
  difficulties: {
    easy: { rows: 11, cols: 11, openFactor: 0.65 },
    medium: { rows: 15, cols: 15, openFactor: 0.5 },
    hard: { rows: 21, cols: 21, openFactor: 0.35 }
  },
  allowMultiSolution: true,
  audio: true
};

/* -------------------------
   DOM refs
   ------------------------- */
const mazeSvg = document.getElementById('maze-canvas');
const startArea = document.getElementById('start-area');
const endArea = document.getElementById('end-area');
const difficultyEl = document.getElementById('difficulty');
const btnStart = document.getElementById('btn-start');
const btnRestart = document.getElementById('btn-restart');
const btnHint = document.getElementById('btn-hint');
const btnUndo = document.getElementById('btn-undo');
const btnSound = document.getElementById('btn-sound');
const moveCountEl = document.getElementById('move-count');
const timeCountEl = document.getElementById('time-count');
const announce = document.getElementById('announce');

/* -------------------------
   State
   ------------------------- */
let grid = null;           // 2D array of cells (0 = wall, 1 = open)
let path = [];             // current user-selected cell indices [ {r,c}, ... ]
let player = null;         // current player cell for arrow movement
let startCell = null;
let endCell = null;
let running = false;
let timer = null;
let timeStart = null;
let moveCount = 0;
let currentDifficulty = difficultyEl.value || 'medium';
let soundOn = true;
let reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* basic sounds (tiny generated via WebAudio or fallback) */
const AUDIO = {
  click: null,
  success: null,
  fail: null
};

/* -------------------------
   Utilities
   ------------------------- */
function announceLive(text){
  announce.textContent = text;
}

function uid(){ return Math.random().toString(36).slice(2,9); }

function sleep(ms){ return new Promise(res => setTimeout(res, ms)); }

/* Event emitter helper (small hook for analytics or integration) */
function emitEvent(name, payload = {}) {
  try {
    if (window.myGameEvents && typeof window.myGameEvents === 'function') {
      window.myGameEvents(name, payload);
    } else {
      console.log('[event]', name, payload);
    }
  } catch (e) {
    console.log('[event:error]', name, payload, e);
  }
}

/* -------------------------
   Maze generation (async)
   - We'll use randomized Prim's variant to create corridors; then carve open cells per openFactor
   - Represent grid as tile grid with cells; 1 = open, 0 = wall
   ------------------------- */

async function generateMazeAsync(rows, cols, openFactor=0.5) {
  // Keep heavy computation asynchronous so it doesn't freeze UI
  return new Promise((resolve) => {
    // Simple randomized DFS (recursive backtracker) on odd grid to create perfect maze, then randomly remove walls per openFactor
    // We'll create a grid with walls and passages
    const r_ = rows, c_ = cols;
    // initialize all walls
    const grid = Array.from({length:r_}, ()=>Array(c_).fill(0));
    // work in cells with odd indices for passages
    const inBounds = (r,c)=> r>0 && c>0 && r<r_-1 && c<c_-1;
    const dirs = [[0,2],[0,-2],[2,0],[-2,0]];
    // start at random odd cell
    const startR = Math.floor(Math.random()*(Math.floor((r_-1)/2))) *2 +1;
    const startC = Math.floor(Math.random()*(Math.floor((c_-1)/2))) *2 +1;
    const stack = [[startR,startC]];
    grid[startR][startC] = 1;
    while(stack.length){
      const [r,c] = stack[stack.length-1];
      const neighbors = [];
      for(const [dr,dc] of dirs){
        const nr = r+dr, nc = c+dc;
        if(inBounds(nr,nc) && grid[nr][nc] === 0) neighbors.push([nr,nc,dr,dc]);
      }
      if(neighbors.length === 0){ stack.pop(); continue; }
      const choice = neighbors[Math.floor(Math.random()*neighbors.length)];
      const [nr,nc,dr,dc] = choice;
      // carve intermediate cell
      grid[r+dr/2][c+dc/2] = 1;
      grid[nr][nc] = 1;
      stack.push([nr,nc]);
    }
    // remove random walls to create additional paths based on openFactor
    const wallCells = [];
    for(let i=1;i<r_-1;i++){
      for(let j=1;j<c_-1;j++){
        if(grid[i][j]===0) wallCells.push([i,j]);
      }
    }
    const removeCount = Math.floor(wallCells.length * (1-openFactor));
    // shuffle
    for(let i=wallCells.length-1;i>0;i--){
      const k = Math.floor(Math.random()*(i+1));
      const t = wallCells[i]; wallCells[i]=wallCells[k]; wallCells[k]=t;
    }
    for(let i=0;i<removeCount;i++){
      const [r,c] = wallCells[i];
      grid[r][c] = 1;
    }
    // Done
    resolve(grid);
  });
}

/* -------------------------
   Path validation & helpers
   ------------------------- */
function neighborsOfCell(r,c){
  const dirs = [[0,1],[1,0],[0,-1],[-1,0]];
  const res = [];
  for(const [dr,dc] of dirs){
    const nr=r+dr, nc=c+dc;
    if(nr>=0 && nr<grid.length && nc>=0 && nc<grid[0].length && grid[nr][nc]===1) res.push([nr,nc]);
  }
  return res;
}

// BFS path existence (validate a complete path from start to end)
function pathExistsBFS(sR,sC,eR,eC){
  const R = grid.length, C = grid[0].length;
  const seen = Array.from({length:R}, ()=>Array(C).fill(false));
  const q = [[sR,sC]];
  seen[sR][sC]=true;
  while(q.length){
    const [r,c] = q.shift();
    if(r===eR && c===eC) return true;
    for(const [nr,nc] of neighborsOfCell(r,c)){
      if(!seen[nr][nc]) { seen[nr][nc]=true; q.push([nr,nc]); }
    }
  }
  return false;
}

// Validate path sequence is continuous and only on open tiles
function validatePathSequence(seq){
  if(!seq || seq.length===0) return false;
  for(let i=0;i<seq.length;i++){
    const {r,c} = seq[i];
    if(!Number.isInteger(r) || !Number.isInteger(c)) return false;
    if(grid[r][c] !== 1) return false;
    if(i>0){
      const pr = seq[i-1];
      const dr = Math.abs(pr.r - r);
      const dc = Math.abs(pr.c - c);
      if(!( (dr===1 && dc===0) || (dr===0 && dc===1) )) return false;
    }
  }
  return true;
}

/* -------------------------
   SVG rendering
   - We render grid cells as squares (rects) and optionally path overlay as polyline
   ------------------------- */
function renderMazeSVG(){
  const rows = grid.length, cols = grid[0].length;
  const tile = CONFIG.tileSize;
  const width = cols * tile, height = rows * tile;
  mazeSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  // clear
  while(mazeSvg.firstChild) mazeSvg.removeChild(mazeSvg.firstChild);
  // background rect
  const ns = "http://www.w3.org/2000/svg";
  const bgRect = document.createElementNS(ns, 'rect');
  bgRect.setAttribute('x',0); bgRect.setAttribute('y',0); bgRect.setAttribute('width',width); bgRect.setAttribute('height',height);
  bgRect.setAttribute('fill','transparent');
  mazeSvg.appendChild(bgRect);

  // draw corridors (open cells) as rounded rects for kid-friendly look
  const group = document.createElementNS(ns,'g');
  group.setAttribute('class','cells');
  for(let r=0;r<rows;r++){
    for(let c=0;c<cols;c++){
      const x = c*tile, y = r*tile;
      const rect = document.createElementNS(ns,'rect');
      rect.setAttribute('x', x+1); rect.setAttribute('y', y+1);
      rect.setAttribute('width', tile-2); rect.setAttribute('height', tile-2);
      rect.setAttribute('rx', Math.max(3, tile*0.12));
      rect.dataset.r = r; rect.dataset.c = c;
      if(grid[r][c]===1){
        rect.setAttribute('fill','white');
        rect.setAttribute('stroke','#eee');
      } else {
        rect.setAttribute('fill','#222');
        rect.setAttribute('stroke','#111');
      }
      // clickable / touchable for tap-to-select
      rect.style.touchAction = "none";
      group.appendChild(rect);
    }
  }
  mazeSvg.appendChild(group);

  // draw start & end markers (as circles)
  const s = document.createElementNS(ns,'circle');
  s.setAttribute('cx', (startCell.c+0.5)*tile );
  s.setAttribute('cy', (startCell.r+0.5)*tile );
  s.setAttribute('r', tile*0.4);
  s.setAttribute('fill','none');
  s.setAttribute('stroke','#ffb3b3');
  s.setAttribute('stroke-width', 4);
  s.setAttribute('class','start-marker');
  mazeSvg.appendChild(s);

  const e = document.createElementNS(ns,'circle');
  e.setAttribute('cx', (endCell.c+0.5)*tile );
  e.setAttribute('cy', (endCell.r+0.5)*tile );
  e.setAttribute('r', tile*0.4);
  e.setAttribute('fill','none');
  e.setAttribute('stroke','#7fd4ff');
  e.setAttribute('stroke-width', 4);
  e.setAttribute('class','end-marker');
  mazeSvg.appendChild(e);

  // path overlay container
  const overlay = document.createElementNS(ns,'g');
  overlay.setAttribute('id','path-overlay');
  mazeSvg.appendChild(overlay);

  // make cells interactive (tap)
  makeCellsInteractive();
}

/* -------------------------
   Interaction: touch/drag drawing
   - We'll track touch/mouse movement, resolve to cell under pointer, add to path if it's contiguous
   ------------------------- */
let pointerActive = false;
let lastCell = null;

function makeCellsInteractive(){
  // add pointerdown/pointermove/pointerup handlers to svg
  mazeSvg.onpointerdown = (ev) => {
    ev.preventDefault();
    pointerActive = true;
    const pt = screenToCell(ev);
    startNewPathAt(pt);
  };
  mazeSvg.onpointermove = (ev) => {
    if(!pointerActive) return;
    ev.preventDefault();
    const pt = screenToCell(ev);
    if(pt) extendPathTo(pt);
  };
  window.onpointerup = (ev) => {
    if(pointerActive) finalizePath();
    pointerActive = false;
    lastCell = null;
  };
  // keyboard navigation
  window.addEventListener('keydown', (ev)=> {
    if(!running) return;
    const keys = ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Escape','Enter'];
    if(!keys.includes(ev.key)) return;
    ev.preventDefault();
    if(ev.key === 'Escape'){ resetPath(); announceLive('Path cancelled'); return; }
    if(ev.key === 'Enter'){ finalizePath(); return; }
    keyboardStep(ev.key);
  });
}

/* convert pointer event to grid cell */
function screenToCell(ev){
  const pt = mazeSvg.createSVGPoint();
  pt.x = ev.clientX; pt.y = ev.clientY;
  const ctm = mazeSvg.getScreenCTM().inverse();
  const local = pt.matrixTransform(ctm);
  const tile = CONFIG.tileSize;
  const c = Math.floor(local.x / tile);
  const r = Math.floor(local.y / tile);
  if(r<0 || c<0 || r>=grid.length || c>=grid[0].length) return null;
  return {r,c};
}

function startNewPathAt(cell){
  path = [];
  moveCount = 0;
  updateHUD();
  if(!cell) return;
  if(grid[cell.r][cell.c]!==1) {
    flashDeadAt(cell);
    return;
  }
  path.push(cell);
  lastCell = cell;
  renderPathOverlay();
}

function extendPathTo(cell){
  if(!cell) return;
  const last = path[path.length-1];
  if(last && last.r===cell.r && last.c===cell.c) return;
  // only allow direct neighbors
  if(last && Math.abs(last.r-cell.r)+Math.abs(last.c-cell.c) === 1){
    // if cell is open
    if(grid[cell.r][cell.c]===1){
      path.push(cell);
      moveCount++;
      updateHUD();
      renderPathOverlay();
      // immediate validation: if we hit a dead end (no neighbors and not end), indicate
      const neigh = neighborsOfCell(cell.r,cell.c).length;
      if(neigh===0 && !(cell.r===endCell.r && cell.c===endCell.c)){
        flashDeadAt(cell);
      }
    } else {
      flashDeadAt(cell);
    }
  } else {
    // optionally allow backtracking (undo)
    const idx = path.findIndex(p => p.r===cell.r && p.c===cell.c);
    if(idx>=0){
      // trim path to idx
      path = path.slice(0, idx+1);
      renderPathOverlay();
    }
  }
}

/* keyboard movement cell-by-cell */
function keyboardStep(key){
  if(!player) {
    player = {...startCell};
    path = [player];
  }
  const dirMap = {
    'ArrowUp': [-1,0],
    'ArrowDown': [1,0],
    'ArrowLeft': [0,-1],
    'ArrowRight': [0,1]
  };
  const d = dirMap[key];
  if(!d) return;
  const nr = player.r + d[0], nc = player.c + d[1];
  if(nr<0||nc<0||nr>=grid.length||nc>=grid[0].length) return;
  if(grid[nr][nc]===1){
    player = {r:nr,c:nc};
    path.push(player);
    moveCount++;
    updateHUD();
    renderPathOverlay();
    // auto-check for win
    if(player.r===endCell.r && player.c===endCell.c){
      onWin();
    }
  } else {
    flashDeadAt({r:nr,c:nc});
  }
}

/* finalize path (user lifts pointer or presses Enter) */
function finalizePath(){
  if(!path || path.length===0) return;
  // is last on end?
  const last = path[path.length-1];
  if(last.r===endCell.r && last.c===endCell.c){
    // validate continuity & acceptance
    if(validatePathSequence(path)){
      onWin();
    } else {
      flashDeadAt(last);
    }
  } else {
    // partial attempt: indicate dead end
    flashDeadAt(last);
    announceLive('Path did not reach the end');
  }
}

function updateHUD(){
  moveCountEl.textContent = moveCount;
}

/* -------------------------
   Visual overlay rendering
   ------------------------- */
function renderPathOverlay(){
  const ns = "http://www.w3.org/2000/svg";
  const overlay = document.getElementById('path-overlay');
  while(overlay.firstChild) overlay.removeChild(overlay.firstChild);
  if(path.length === 0) return;
  // draw polyline connecting centers
  const poly = document.createElementNS(ns,'polyline');
  const tile = CONFIG.tileSize;
  const pts = path.map(p => `${(p.c+0.5)*tile},${(p.r+0.5)*tile}`).join(' ');
  poly.setAttribute('points', pts);
  poly.setAttribute('class','path-highlight');
  poly.setAttribute('fill','none');
  overlay.appendChild(poly);
}

/* -------------------------
   Hint & Undo
   ------------------------- */
/* -------------------------
   Hint, Undo, Start/End click handling, and auto-solve animation
   ------------------------- */

function undoLastStep(){
  if(path.length>0){
    path.pop();
    renderPathOverlay();
    announceLive('Undo last step');
    emitEvent('undo_step', {moves: moveCount});
  } else {
    announceLive('Nothing to undo');
  }
}

function showHint(){
  // Determine from where: last touched cell or start
  const from = path.length>0 ? path[path.length-1] : startCell;
  const next = bfsNextStep(from.r, from.c, endCell.r, endCell.c);
  if(next){
    // create visible filled circle at tile center with 'hint-pulse' class
    const ns = "http://www.w3.org/2000/svg";
    const tile = CONFIG.tileSize;
    const cx = (next[1] + 0.5) * tile;
    const cy = (next[0] + 0.5) * tile;
    const circ = document.createElementNS(ns, 'circle');
    circ.setAttribute('cx', cx);
    circ.setAttribute('cy', cy);
    circ.setAttribute('r', Math.max(6, tile*0.28));
    circ.setAttribute('class', 'hint-pulse');
    circ.setAttribute('aria-hidden','true');
    mazeSvg.appendChild(circ);
    // remove after animation
    const ttl = reducedMotion ? 700 : 1200;
    setTimeout(()=> { if(circ && circ.parentNode) circ.parentNode.removeChild(circ); }, ttl);
    announceLive('Hint: next step highlighted');
    emitEvent('hint_used', {from, next});
  } else {
    announceLive('No hint available');
  }
}

/* BFS returning only the very next step (used by showHint)
   note: returns [r,c] or null */
function bfsNextStep(sR,sC,eR,eC){
  const path = bfsFullPath(sR,sC,eR,eC);
  if(!path || path.length < 2) return null;
  return path[1]; // second node is the next step (path[0] is start)
}

/* BFS that returns the entire shortest path array of [r,c] from s->e or null */
function bfsFullPath(sR,sC,eR,eC){
  if(!grid) return null;
  const R = grid.length, C = grid[0].length;
  const prev = Array.from({length:R}, ()=>Array(C).fill(null));
  const q = [[sR,sC]];
  prev[sR][sC] = 'start';
  while(q.length){
    const [r,c] = q.shift();
    if(r===eR && c===eC) break;
    for(const [nr,nc] of neighborsOfCell(r,c)){
      if(prev[nr][nc]===null){
        prev[nr][nc] = [r,c];
        q.push([nr,nc]);
      }
    }
  }
  if(prev[eR][eC]===null) return null; // no path
  // build path by walking back
  const out = [];
  let cur = [eR,eC];
  while(cur){
    out.unshift(cur);
    const p = prev[cur[0]][cur[1]];
    if(!p || p === 'start') break;
    cur = p;
  }
  // include starting node explicitly if prev[start] === 'start'
  if(out.length>0 && (out[0][0] !== sR || out[0][1] !== sC)){
    out.unshift([sR,sC]);
  }
  return out;
}

/* Animate a solved path by stepping through and rendering */
async function animatePath(pathNodes, opts = { stepMs: 80 }){
  if(!Array.isArray(pathNodes) || pathNodes.length===0) return;
  running = false; // block other input during animation
  const oldPath = path.slice();
  path = [];
  renderPathOverlay();
  const stepMs = opts.stepMs || 80;
  for(let i=0;i<pathNodes.length;i++){
    const {r,c} = pathNodes[i];
    path.push({r,c});
    renderPathOverlay();
    // small delay (respect reduced-motion)
    if(!reducedMotion) await sleep(stepMs);
  }
  // finalize animation & restore running
  running = true;
  announceLive('Auto-solve shown');
  emitEvent('auto_solve_shown', {length: pathNodes.length});
}

/* make start and end side icons interactive */
function wireStartEndPanel(){
  const startPanel = document.getElementById('start-svg');
  const endPanel = document.getElementById('end-svg');

  if(startPanel){
    startPanel.setAttribute('role','button');
    startPanel.setAttribute('tabindex','0');
    startPanel.addEventListener('click', (e) => {
      resetToStart();
    });
    startPanel.addEventListener('keydown', (e) => {
      if(e.key === 'Enter' || e.key === ' ') resetToStart();
    });
  }

  if(endPanel){
    endPanel.setAttribute('role','button');
    endPanel.setAttribute('tabindex','0');
    endPanel.addEventListener('click', async (e) => {
      // show animated auto-solve from current (or start) to end
      const from = path.length>0 ? path[path.length-1] : startCell;
      const full = bfsFullPath(from.r, from.c, endCell.r, endCell.c) || bfsFullPath(startCell.r, startCell.c, endCell.r, endCell.c);
      if(full){
        // convert to {r,c} list for animatePath
        const nodes = full.map(([r,c]) => ({r,c}));
        await animatePath(nodes, { stepMs: Math.max(30, reducedMotion? 0 : 80) });
      } else {
        announceLive('No path to end');
      }
    });
    endPanel.addEventListener('keydown', (e) => {
      if(e.key === 'Enter' || e.key === ' ') endPanel.click();
    });
  }
}

/* Helper: reset the current path/player back to the start */
function resetToStart(){
  path = [];
  player = null;
  moveCount = 0;
  updateHUD();
  renderPathOverlay();
  // ensure viewport focuses or announces
  announceLive('Reset to start');
  emitEvent('reset_to_start', {});
}


/* -------------------------
   Feedback animations
   ------------------------- */
function flashDeadAt(cell){
  highlightCell(cell.r,cell.c,'path-dead');
  if(soundOn && AUDIO.fail) AUDIO.fail.play();
  announceLive('Dead end');
}

/* -------------------------
   Win handling
   ------------------------- */
async function onWin(){
  running = false;
  // stop timer
  stopTimer();
  announceLive('You reached the yarn! You win!');
  // success animation: pulse overlay
  const overlay = document.getElementById('path-overlay');
  if(overlay){
    overlay.querySelectorAll('*').forEach(el => el.classList.add('path-valid'));
    if(soundOn && AUDIO.success) AUDIO.success.play();
  }
  // store best result
  try {
    const key = `maze_best_${currentDifficulty}`;
    const prev = JSON.parse(localStorage.getItem(key) || 'null');
    const time = (performance.now()-timeStart)/1000;
    const score = { time: time, moves: moveCount, date: new Date().toISOString() };
    if(!prev || time < prev.time){
      localStorage.setItem(key, JSON.stringify(score));
      announceLive('New best time saved');
    }
  } catch(e){}
}

/* -------------------------
   Timer
   ------------------------- */
function startTimer(){
  timeStart = performance.now();
  timer = setInterval(()=>{
    const t = ((performance.now()-timeStart)/1000).toFixed(1);
    timeCountEl.textContent = t;
  }, 100);
}
function stopTimer(){
  if(timer) { clearInterval(timer); timer = null; }
}

/* -------------------------
   Game boot & wiring
   ------------------------- */
async function buildAndRender(){
  // difficulty chosen
  currentDifficulty = difficultyEl.value || 'medium';
  const d = CONFIG.difficulties[currentDifficulty];
  // generate grid async
  announceLive('Generating maze...');
  grid = await generateMazeAsync(d.rows, d.cols, d.openFactor);
  // pick start & end on open cells far apart
  const openCells = [];
  for(let r=0;r<grid.length;r++) for(let c=0;c<grid[0].length;c++) if(grid[r][c]===1) openCells.push([r,c]);
  // naive pick: start near left edge, end near right edge; ensure path exists
  function pickCell(side){
    const candidates = openCells.filter(([r,c]) => {
      if(side==='left') return c < Math.floor(grid[0].length/3);
      if(side==='right') return c > Math.floor(grid[0].length*2/3);
      return true;
    });
    return candidates[Math.floor(Math.random()*candidates.length)];
  }
  const s = pickCell('left');
  const e = pickCell('right');
  startCell = {r:s[0], c:s[1]};
  endCell = {r:e[0], c:e[1]};
  // ensure there is a path (in rare case no path, regenerate)
  if(!pathExistsBFS(startCell.r, startCell.c, endCell.r, endCell.c)){
    // try regenerate (async)
    return buildAndRender();
  }
  // render
  renderMazeSVG();
  // reset state
  path = [];
  player = null;
  moveCount = 0;
  updateHUD();
  running = true;
  // start time
  stopTimer();
  startTimer();
  announceLive(`Maze ready. Difficulty: ${currentDifficulty}`);
}

/* -------------------------
   UI wiring
   ------------------------- */
document.addEventListener('DOMContentLoaded', async ()=> {
  // load preferences
  currentDifficulty = localStorage.getItem('maze_diff') || difficultyEl.value || 'medium';
  difficultyEl.value = currentDifficulty;
  soundOn = (localStorage.getItem('maze_sound') || '1') === '1';
  btnSound.setAttribute('aria-pressed', String(soundOn));
  // init simple audio (tiny oscillator beeps)
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    function beep(freq=440, time=0.05){
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.frequency.value = freq;
      g.gain.value = 0.001;
      o.start();
      g.gain.exponentialRampToValueAtTime(0.1, ctx.currentTime + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + time);
      o.stop(ctx.currentTime + time + 0.02);
    }
    AUDIO.click = { play: ()=>beep(880,0.06) };
    AUDIO.success = { play: ()=>beep(560,0.18) };
    AUDIO.fail = { play: ()=>beep(160,0.12) };
  } catch(e){}
  // wire controls
  btnStart.addEventListener('click', ()=> { if(AUDIO.click && soundOn) AUDIO.click.play(); buildAndRender(); });
  btnRestart.addEventListener('click', ()=> { if(AUDIO.click && soundOn) AUDIO.click.play(); buildAndRender(); });
  difficultyEl.addEventListener('change', (ev)=> {
    currentDifficulty = ev.target.value;
    localStorage.setItem('maze_diff', currentDifficulty);
  });
  btnHint.addEventListener('click', ()=> { if(AUDIO.click && soundOn) AUDIO.click.play(); showHint(); });
  btnUndo.addEventListener('click', ()=> { if(AUDIO.click && soundOn) AUDIO.click.play(); undoLastStep(); });
  btnSound.addEventListener('click', ()=> { soundOn = !soundOn; btnSound.setAttribute('aria-pressed', String(soundOn)); localStorage.setItem('maze_sound', soundOn?'1':'0'); announceLive('Sound toggled'); });

  wireStartEndPanel();
  
  // starting game initially
  buildAndRender();
});
