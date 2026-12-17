export interface LogoPaletteEntry {
  color: string;
  transparent?: boolean;
}

export const PARROT_PALETTE: Record<string, LogoPaletteEntry> = {
  '.': { color: '', transparent: true },
  Y: { color: '#ffd23f' }, // sunny yellow body
  y: { color: '#ffe98a' }, // light yellow highlight / crest
  O: { color: '#ff9a2e' }, // orange shoulder/neck
  o: { color: '#e07119' }, // deep orange
  R: { color: '#e8452c' }, // red-orange face patch
  r: { color: '#ff7a4a' }, // bright face highlight
  G: { color: '#56b84f' }, // green wing
  g: { color: '#2f8a3f' }, // dark green
  B: { color: '#2f86d8' }, // blue wing tips
  b: { color: '#1f5fa8' }, // dark blue
  D: { color: '#33241a' }, // dark eye
  W: { color: '#fff8e7' }, // white eye ring
  K: { color: '#2a1f18' }, // beak
  k: { color: '#5b4636' }, // beak highlight
  F: { color: '#8d6e63' }, // feet
  T: { color: '#236b3a' }, // tail dark green
  t: { color: '#1b7896' }, // tail teal/blue
  P: { color: '#ff8e7a' }, // cheek
  S: { color: '#fff6c2' }, // sparkle
  N: { color: '#6d4c33' }, // branch
  n: { color: '#8a6344' }, // branch highlight
  L: { color: '#3f8f3a' }, // leaf
};

// 28 columns x 26 rows: a golden sun conure (Aratinga solstitialis) facing
// left, perched on a branch: yellow-orange body, red-orange face, black beak,
// white eye ring, green wing with blue tips, long teal tail, grey feet.
const BASE_GRID = [
  '..........yyy...............',
  '.........yYYYy..............',
  '........yYYYYYy.............',
  '.......yYYYYYYYy............',
  '......yYYYYYYYYYy...........',
  '.....yYYYYWWWYYYYy..........',
  '....KYYYWWWDDWYYYYy.........',
  '...KKYYYWWWDDWYYYYY.........',
  '..KKKYYRRWWWWWYYYYY.........',
  '...KKRRRRRYYYYYYYYY.........',
  '....KRRRRRYYYYYYYYYY........',
  '.....RRRRYYYYYYYYYYYO.......',
  '......RRYYYYYYYYYYYYO.......',
  '......YYYYYYYYYYYYYYOO......',
  '.......YYYYYYYYYYYYYOO......',
  '.......YYYYYYYYYYYYOGGG.....',
  '........YYYYYYYYYYOGGGG.....',
  '.........YYYYYYYYOGGGGBB....',
  '..........YYYYYYOGGGGBBB....',
  '...........YYYYOGGGGGBBBb...',
  '...........OOYYOGGGGGBBbb...',
  '............FF.F.GGGGBb.tt..',
  '............FF.F...GG..ttt..',
  '..........nNNNNNNNNNNN..ttt.',
  '.........LNNNNNNNNNNNNn.ttt.',
  '........LL.NNNNNNNNNN...ttt.',
];

export const PARROT_WIDTH = BASE_GRID[0].length;
const BASE_HEIGHT = BASE_GRID.length;
const BIRD_ROWS = 23; // branch starts on row 23 and stays static

function shiftRow(row: string, dx: number): string {
  if (dx === 0) return row;
  if (dx > 0) return '.'.repeat(dx) + row.slice(0, row.length - dx);
  return row.slice(-dx) + '.'.repeat(-dx);
}

/** Produce one animation frame for the welcome logo. */
export function parrotFrame(tick: number): string[][] {
  const grid = BASE_GRID.map((r) => r.split(''));
  const height = grid.length;
  const width = PARROT_WIDTH;

  // Gentle bob: the bird (not the branch) bounces down by 1 pixel every 6 ticks.
  const phase = Math.floor(tick / 6) % 4;
  const bob = phase === 1 || phase === 2 ? 1 : 0;
  const shifted: string[][] = [];
  for (let y = 0; y < height; y++) {
    if (y >= BIRD_ROWS || bob === 0) {
      shifted.push(grid[y].slice());
    } else {
      const srcRow = y - bob;
      if (srcRow >= 0) shifted.push(grid[srcRow].slice());
      else shifted.push(new Array(width).fill('.'));
    }
  }

  // Tail sway: teal tail-tip pixels on rows 21..22 shift by 1 pixel.
  const sway = Math.floor(tick / 4) % 2 === 0 ? 1 : -1;
  for (let y = 21; y < BIRD_ROWS; y++) {
    const row = shifted[y];
    const tailXs: number[] = [];
    for (let x = 0; x < width; x++) {
      if (row[x] === 't') tailXs.push(x);
    }
    if (tailXs.length > 0) {
      const copy = row.slice();
      for (const x of tailXs) copy[x] = '.';
      for (const x of tailXs) {
        const nx = x + sway;
        if (nx >= 0 && nx < width && (copy[nx] === '.' || copy[nx] === 't')) copy[nx] = 't';
        else copy[x] = 't';
      }
      shifted[y] = copy;
    }
  }

  // Blink: close the eye briefly every 26 ticks (2 ticks ≈ 300ms).
  if (tick % 26 < 2) {
    for (let y = 5; y <= 8; y++) {
      for (let x = 8; x <= 13; x++) {
        if (shifted[y][x] === 'D' || shifted[y][x] === 'W') shifted[y][x] = 'y';
      }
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
export const MINI_PARROT = ['  yY. ', ' KWYY ', ' KRRYY', '  YYYG', '   TG '];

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
