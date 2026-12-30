// The audit report keeps its FAIL. This decides only the exit code, which emails the owner:
// a source that is out while the page still shows a valid value needs nobody.
export function sourceAuditAlarm(report, publishedRows) {
  if (!report || report.buildExitCode !== 0 || report.checkExitCode !== 0) return { alarm: true, failing: [], outdated: [] };
  const failing = [...new Set([...(report.unexpectedFallbackRows || []), ...(report.unexpectedFetchFailures || []),
    ...(report.unexpectedDegradedLiveRows || [])].map(row => row.id))].sort();
  const published = new Map((publishedRows || []).map(row => [row.id, row]));
  // Still failing after the weekly page itself had to mark the value as out of date or missing.
  const outdated = failing.filter(id => published.get(id)?.stale !== false || published.get(id).status === 'unknown');
  return { alarm: outdated.length > 0 || (report.status === 'fail' && failing.length === 0), failing, outdated };
}
