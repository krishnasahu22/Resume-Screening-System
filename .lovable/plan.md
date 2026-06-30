## Goal
Replace the current "simple average of all completed file durations" with an **exponentially weighted moving average (EWMA)** so per-file ETAs stabilize quickly after the first couple of files and adapt smoothly as later files complete.

## Why change it
Today `avgDurationMs` is a plain mean over `completedDurationsRef.current`. That has two problems:
- The very first sample dominates — if file #1 happens to be slow/fast, every subsequent ETA inherits that bias for a long time.
- Later samples carry the same weight as old ones, so the estimate is slow to react when files vary in size or the AI gateway speeds up / slows down mid-batch.

EWMA fixes both: it seeds quickly, then weights recent files more.

## What changes (scope: `src/routes/index.tsx` only)

1. **Replace the rolling array with a single smoothed scalar.**
   - Swap `completedDurationsRef = useRef<number[]>([])` for `smoothedDurationRef = useRef<number | null>(null)` plus `samplesRef = useRef<number>(0)` (sample count, used only for the warm-up rule).
   - In `processOne`, after each file finishes (success **or** error), update:
     ```ts
     const duration = Date.now() - startTime;
     const prev = smoothedDurationRef.current;
     const alpha = 0.4; // smoothing factor — higher = more reactive
     smoothedDurationRef.current =
       prev == null ? duration : alpha * duration + (1 - alpha) * prev;
     samplesRef.current += 1;
     ```
   - Reset both refs in `reset()` and at the start of `handleRun` (matching today's behavior).

2. **Recompute `avgDurationMs` from the smoothed value.**
   - `avgDurationMs` becomes `smoothedDurationRef.current ?? 0`. The dependency stays `[rows]` so the value picks up on each progress tick (same re-render cadence as today).
   - No changes to `eta` or to `<ResultRow>` — they keep consuming `avgDurationMs` and per-row `startedAt`.

3. **Warm-up guard (optional polish, included).**
   - When `samplesRef.current === 1`, the EWMA equals the single sample (already noisy). That matches today's behavior, so no extra gating needed. The `formatEta` floor of `1s` stays.

## Technical notes
- `alpha = 0.4` is a good default for batch sizes of 5–50 files (≈ effective window of ~4 recent samples). Easy to tune later; no UI knob.
- Refs (not state) keep us from causing extra re-renders; the existing 250–400ms progress-timer renders are what surface the updated ETA, same as today.
- No changes to the queue-level ETA logic, the `QueueStatus` component, server functions, or styling.

## Out of scope
- No new UI affordances (no "stabilizing…" label, no confidence indicator).
- No change to how `startedAt` per file is tracked.
- No persistence across scans.
