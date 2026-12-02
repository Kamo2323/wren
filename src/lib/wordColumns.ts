// Where each Dictionary word sits in the A-to-Z index: down the first column, then the next. The columns are as
// even as they can be, with any extra words in the first ones (19 words in 3 columns: 7, 6, 6). The page works
// out the spots for both of its layouts and the stylesheet picks one by the panel's width.

export interface WordSpot {
  /** Both count from 1, like CSS grid lines. */
  col: number;
  row: number;
}

export function wordSpot(index: number, total: number, columns: number): WordSpot {
  const base = Math.floor(total / columns);
  const longer = total % columns; // this many columns hold one more word
  const inLonger = longer * (base + 1);
  if (index < inLonger) return { col: Math.floor(index / (base + 1)) + 1, row: (index % (base + 1)) + 1 };
  const rest = index - inLonger;
  return { col: longer + Math.floor(rest / base) + 1, row: (rest % base) + 1 };
}
