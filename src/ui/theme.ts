export const THEME = {
  brand: '#ff9d2e',
  brandBright: '#ffc857',
  yellow: '#ffd23f',
  orange: '#f08a24',
  red: '#e5533d',
  green: '#4fb35b',
  greenDim: '#2f8f45',
  blue: '#3f8fd6',
  cyan: '#2fa8a0',
  purple: '#b06fd8',
  pink: '#e87fa4',
  dim: '#8a8378',
  muted: '#a69b8c',
  text: '#eee7da',
  border: '#e29a45',
  modalBg: '#1e1a15',
  modalFg: '#f1e8d8',
  selectedBg: '#c77b22',
  selectedFg: '#1b1208',
  statusBg: '#33261a',
  statusFg: '#ffe8bf',
  headerBg: '#2c2118',
  headerFg: '#ffe9c4',
  selectionBg: '#2f4a78',
  selectionFg: '#ffffff',
  hoverBg: '#3a2c1e',
  error: '#ff6b5e',
  success: '#7ad17a',
  warn: '#ffcf5c',
  code: '#b9c98f',
  codeHeader: '#67c7b3',
  table: '#7fc8e8',
  // Distinct outline-level palette (level 1..10, then cycles). Chosen to stay
  // readable on both dark and light terminals and to separate adjacent levels.
  headingLevels: [
    '#ff8c42', // 1 orange
    '#ffd23f', // 2 gold
    '#7bd88f', // 3 green
    '#4fd6c8', // 4 teal
    '#5fa8f5', // 5 blue
    '#c084fc', // 6 purple
    '#f472b6', // 7 pink
    '#f87171', // 8 red
    '#a3e635', // 9 lime
    '#94a3b8', // 10 slate
  ],
};

export function headingColor(level: number): string {
  return THEME.headingLevels[(Math.max(1, level) - 1) % THEME.headingLevels.length];
}
