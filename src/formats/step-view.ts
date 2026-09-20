/** Vertical extent that preserves the complete authored STEP window. */
export function fittedStepViewHeight(width: number, height: number, aspect: number): number {
  return Math.max(height, width / Math.max(aspect, 1e-12), 1e-9);
}
