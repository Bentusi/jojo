export interface LogoPaletteEntry {
  color: string;
  transparent?: boolean;
}

export const PARROT_PALETTE: Record<string, LogoPaletteEntry> = {
  '.': { color: '', transparent: true },
  Y: { color: '#ffd84d' }, // sunny yellow body
  y: { color: '#fff0a6' }, // light yellow highlight / crest / belly
  O: { color: '#ffa53a' }, // orange
  o: { color: '#e2761f' }, // deep orange
  R: { color: '#f45b3a' }, // red-orange face mask
  r: { color: '#ff8a5c' }, // bright face highlight
  P: { color: '#ff9684' }, // rosy cheek blush
  W: { color: '#fffaee' }, // white eye ring
  D: { color: '#261914' }, // dark eye
  Q: { color: '#ffffff' }, // eye glint
  K: { color: '#281d17' }, // dark hooked beak
  k: { color: '#5a483e' }, // beak highlight
  G: { color: '#59c35a' }, // green wing
  g: { color: '#2f8f46' }, // dark green wing shade
  l: { color: '#a3eb7a' }, // light green wing highlight
  B: { color: '#3aa0ee' }, // blue flight feathers
  b: { color: '#2165b5' }, // dark blue
  T: { color: '#1d825c' }, // dark teal tail feather
  t: { color: '#1aa6ba' }, // bright teal tail feather
  F: { color: '#ff9a6c' }, // coral feet
  S: { color: '#fff6c2' }, // sparkle
  N: { color: '#8a5a3c' }, // branch
  n: { color: '#a8714d' }, // branch highlight
  m: { color: '#65412b' }, // branch shadow
  L: { color: '#45a84a' }, // leaf dark green
  z: { color: '#7fd96a' }, // leaf highlight
};

// 28 columns x 26 rows: a cartoon golden sun conure (Aratinga solstitialis)
// facing left, perched on a leafy branch. Oversized round head with a
// two-feather crest, big glossy black eye with a white ring and sparkle,
// hooked black beak, rosy cheek blush, chubby yellow body, folded green wing
// with blue flight feathers, long teal/blue tail, coral feet.
const BASE_GRID = [
  '..........yy..yy............',
  '........yYYyyYYy............',
  '......yORRROYYYY............',
  '.....yORRROOYYYYY...........',
  '....yOrRRROOYYYYYY..........',
  '...yOrRRRROOYYYYYY..........',
  '...yrRWWWRROOYYYYYY.........',
  '..yOrWDDDWROOYYYYYY.........',
  '..yrRWDQDWROOYYYYYY.........',
  '..yKKWDDDWROOYYYYYY.........',
  '.KkKKPWWWRROYYYYYYY.........',
  'KKKKrPPRRROYYYYYYY..........',
  '.KKKyrRRRROYYYYgGG..........',
  '..KKYyORROYYYYgGllGg........',
  '...KKYyOORYYYgGllGGGg.......',
  '......OYyyYYYgGGlGGGGg......',
  '......OYYyyYYgGGGGgGGg......',
  '.......OYyyYYYgGGGGgBB......',
  '...zL..OYYyyYYYgGGGGgBBB....',
  '.zLLz...OYyyYYYYgGGGgBBB....',
  'zLLL....YOoyyYYYOYgBBbbTt...',
  '.LLLz....YFFyOFFOY..BbTtTb..',
  '..LLn....FoFYFoFY.....TtTb..',
  '....nNNNnNNNNnNNNNnNNn.TtBb.',
  '..NNNNmNNNNmNNNNmNNNNm.tTbB.',
  '........................T.b.',
];

export const PARROT_WIDTH = BASE_GRID[0].length;
const BASE_HEIGHT = BASE_GRID.length;
const BODY_ROWS = 22; // feet on row 22 stay planted while the body bobs

/** Produce one animation frame for the welcome logo. */
export function parrotFrame(tick: number): string[][] {
  const grid = BASE_GRID.map((r) => r.split(''));
  const height = grid.length;
  const width = PARROT_WIDTH;

  // Gentle bob: the body bounces down by 1 pixel every 6 ticks while the
  // feet, branch and tail tip stay planted.
  const phase = Math.floor(tick / 6) % 4;
  const bob = phase === 1 || phase === 2 ? 1 : 0;
  const shifted: string[][] = [];
  for (let y = 0; y < height; y++) {
    if (y < BODY_ROWS && bob === 1) {
      shifted.push(y === 0 ? new Array(width).fill('.') : grid[y - 1].slice());
    } else {
      shifted.push(grid[y].slice());
    }
  }

  // Tail sway: shift the lower tail rows (22..25) by one pixel.
  const sway = [0, -1, 0, 1][Math.floor(tick / 4) % 4];
  const isTail = (ch: string) => ch === 'T' || ch === 't' || ch === 'B' || ch === 'b';
  if (sway !== 0) {
    for (let y = 22; y < height; y++) {
      const row = shifted[y];
      const copy = row.slice();
      const cells: [number, string][] = [];
      for (let x = 0; x < width; x++) {
        if (isTail(row[x])) {
          cells.push([x, row[x]]);
          copy[x] = '.';
        }
      }
      for (const [x, ch] of cells) {
        const nx = x + sway;
        if (nx >= 0 && nx < width && (copy[nx] === '.' || isTail(copy[nx]))) copy[nx] = ch;
        else copy[x] = ch;
      }
      shifted[y] = copy;
    }
  }

  // Blink: close the eye briefly every 26 ticks (2 ticks ≈ 300ms).
  if (tick % 26 < 2) {
    const eyeTop = 6 + bob; // eye spans rows 6..10 and columns 5..9
    for (let y = eyeTop; y <= eyeTop + 4; y++) {
      for (let x = 5; x <= 9; x++) {
        const ch = shifted[y]?.[x];
        if (ch === 'D' || ch === 'W' || ch === 'Q') {
          shifted[y][x] = y === eyeTop + 4 && x === 5 ? 'P' : 'R';
        }
      }
    }
    // Closed eyelid: a short dark line.
    const lidY = eyeTop + 2;
    for (let x = 6; x <= 8; x++) {
      if (shifted[lidY]?.[x] !== '.') shifted[lidY][x] = 'D';
    }
  }

  // Sparkles twinkling around the bird.
  const sparklePhase = tick % 14;
  const sparkles: [number, number][] = [
    [1, 21],
    [3, 24],
    [8, 1],
    [15, 2],
    [11, 25],
  ];
  sparkles.forEach(([y, x], i) => {
    if ((sparklePhase + i * 4) % 14 < 5 && y < height && x < width) {
      if (shifted[y][x] === '.') shifted[y][x] = 'S';
    }
  });

  return shifted;
}

/** A tiny one-line parrot icon fallback. */
export const MINI_PARROT = [
  '  yy  ',
  ' yYYy ',
  'KWDDY ',
  ' KYYG ',
  '  tT  ',
];

export interface CellPair {
  top: string;
  bottom: string;
}

/** Convert pixel grid rows into terminal row pairs for the upper-half block renderer. */
export function parrotPairs(tick: number): CellPair[][] {
  const grid = parrotFrame(tick);
  const cells: CellPair[][] = [];
  for (let y = 0; y < grid.length; y += 2) {
    const row: CellPair[] = [];
    for (let x = 0; x < PARROT_WIDTH; x++) {
      row.push({ top: grid[y]?.[x] ?? '.', bottom: grid[y + 1]?.[x] ?? '.' });
    }
    cells.push(row);
  }
  return cells;
}

export const PARROT_CELL_HEIGHT = Math.ceil(BASE_HEIGHT / 2);
