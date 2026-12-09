import assert from 'node:assert/strict';
import { effectiveClockIn } from '../supabase/functions/attendance-kiosk-api/clock-in-time.js';

const now = new Date('2026-12-09T02:00:20Z');
assert.equal(effectiveClockIn(now, '2026-12-09T02:00:00Z').toISOString(), '2026-12-09T02:00:00.000Z');
assert.equal(effectiveClockIn(now, '2026-12-09T01:58:50Z').toISOString(), '2026-12-09T01:58:50.000Z');
for (const value of [null, '', 'invalid', '2026-12-09T02:00:25Z', '2026-12-09T01:58:49Z'])
  assert.equal(effectiveClockIn(now, value), now, `Reject untrusted or stale start ${value}`);
console.log('PASS: server face start within 90 seconds counts as clock-in; future, stale and absent timestamps do not.');
