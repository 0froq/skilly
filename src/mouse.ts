/**
 * Wheel support. Ink has no pointer events, so the app asks the terminal for
 * them the way every other TUI does: SGR mouse reporting, which prints one
 * `ESC [ < button ; column ; row M` per event. Offsets are 1-based and count the
 * cells of the whole terminal, which is what a screen has to compare against to
 * decide which pane the pointer is over.
 */
export const MOUSE_ON = '\x1b[?1000h\x1b[?1006h';
export const MOUSE_OFF = '\x1b[?1006l\x1b[?1000l';

/** One notch of the wheel: 1 up, 1 down. */
export type Wheel = { direction: -1 | 1; column: number; row: number };

/** A pane, in terminal cells, 1-based and inclusive. */
export type Pane = { top: number; bottom: number; left: number; right: number };

const REPORT = /\x1b\[<(\d+);(\d+);(\d+)M/g;
/**
 * One whole report, as Ink hands it over: the parser resolves the sequence and
 * only strips the escape, so this is what a query field would otherwise receive.
 */
export const MOUSE_REPORT = /^\x1b?\[<\d+;\d+;\d+[Mm]$/;
/** Wheel up and down are button 64 and 65, plus 4, 8 or 16 for held modifiers. */
const MODIFIERS = 4 | 8 | 16;

/**
 * Every wheel notch in one chunk of stdin. A fast scroll can put several reports
 * in one read, and a chunk can also carry keys, so anything that is not a wheel
 * report is dropped.
 */
export function parseWheel(chunk: string): Wheel[] {
  const wheels: Wheel[] = [];
  for (const match of chunk.matchAll(REPORT)) {
    const button = Number(match[1]) & ~MODIFIERS;
    if (button !== 64 && button !== 65) continue;
    wheels.push({
      direction: button === 64 ? -1 : 1,
      column: Number(match[2]),
      row: Number(match[3]),
    });
  }
  return wheels;
}

/** Whether a report landed on a pane. */
export function onPane(pane: Pane, wheel: Wheel): boolean {
  return (
    wheel.column >= pane.left &&
    wheel.column <= pane.right &&
    wheel.row >= pane.top &&
    wheel.row <= pane.bottom
  );
}
