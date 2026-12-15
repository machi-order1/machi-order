(() => {
  const entry = document.querySelector('[data-attendance-entry]');
  if (!entry) return;

  const key = 'machi_attendance_entry_last_activity';
  const idlePeriod = 2 * 60 * 60 * 1000;
  let lastActivity = 0;
  let timer;

  function readLastActivity() {
    try {
      return Math.max(lastActivity, Number(localStorage.getItem(key)) || 0);
    } catch {
      return lastActivity;
    }
  }

  function remindAfterIdle() {
    clearTimeout(timer);
    if (document.hidden) return;
    const remaining = readLastActivity() + idlePeriod - Date.now();
    if (remaining > 0) timer = setTimeout(remindAfterIdle, remaining);
    else entry.classList.add('punch-due');
  }

  function recordActivity(opening) {
    if (document.hidden) return;
    const now = Date.now();
    const previous = readLastActivity();
    const due = !previous || previous > now || now - previous >= idlePeriod;
    if (opening || due) entry.classList.toggle('punch-due', due);
    else entry.classList.remove('punch-due');

    lastActivity = now;
    try { localStorage.setItem(key, String(now)); } catch { /* This tab still works. */ }
    remindAfterIdle();
  }

  document.addEventListener('click', () => recordActivity(false), true);
  document.addEventListener('keydown', () => recordActivity(false), true);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer);
    else recordActivity(true);
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && !document.hidden) remindAfterIdle();
  });
  recordActivity(true);
})();
