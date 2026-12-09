// Only a server-recorded face attempt can be supplied by the caller of this
// helper. Keep the small grace window bounded and preserve the receipt time.
export function effectiveClockIn(now, verifiedFaceStart, maxDelayMs = 90000) {
  const start = verifiedFaceStart ? Date.parse(verifiedFaceStart) : NaN;
  return Number.isFinite(start) && start <= now.getTime() &&
      now.getTime() - start <= maxDelayMs ? new Date(start) : now;
}
