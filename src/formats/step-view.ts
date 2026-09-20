/** Vertical extent that preserves the complete authored STEP window. */
export function fittedStepViewHeight(width: number, height: number, aspect: number): number {
  return Math.max(height, width / Math.max(aspect, 1e-12), 1e-9);
}

/** Disabled STEP clipping flags leave the fitted camera limits in place. */
export function stepViewDepthRange(
  view: { frontPlaneDistance?: number; backPlaneDistance?: number },
  scale: number,
  fallbackNear: number,
  fallbackFar: number,
  perspective: boolean,
): { near: number; far: number } {
  const front = view.frontPlaneDistance === undefined ? fallbackNear : view.frontPlaneDistance * scale;
  const near = perspective ? Math.max(1e-6, front) : front;
  const back = view.backPlaneDistance === undefined ? fallbackFar : view.backPlaneDistance * scale;
  return { near, far: Math.max(back, near + 1e-6) };
}
