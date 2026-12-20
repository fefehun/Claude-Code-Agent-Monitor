/**
 * @file source-filter.js
 * @description Shared helper for the "data scope" feature: restricting a query
 * to sessions collected from a chosen set of machines (see server/db.js
 * `sessions.source` and server/lib/remote-sync.js).
 *
 * The client passes `?sources=local,src_abc,machine:<id>,...` on any data
 * endpoint. Absent or empty means "all sources" (no filter) so every existing
 * caller and the zero-config default are unaffected. Tokens:
 *   - `local`        — sessions of the dashboard host itself (not ones its
 *                      CCAM machine agents sent: those carry `machine_id`);
 *   - `machine:<id>` — sessions of one CCAM machine (`sessions.machine_id`);
 *   - anything else  — a remote data source id (`sessions.source`). This module turns that query param into a
 * SQL fragment that is safe to append to any WHERE clause — either directly on
 * `sessions.source`, or, for tables that only carry a `session_id`, as a
 * subquery so complex aggregate SQL (stats, analytics) needs only one extra AND.
 *
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

/**
 * Parse the `sources` query param into a de-duplicated list, or null for
 * "all sources" (no filtering).
 * @param {import("express").Request} req
 * @returns {string[]|null}
 */
function parseSources(req) {
  const raw = req.query ? req.query.sources : undefined;
  if (typeof raw !== "string") return null;
  const list = [
    ...new Set(
      raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ];
  return list.length > 0 ? list : null;
}

const MACHINE_PREFIX = "machine:";

/** Split scope tokens into the dashboard host, remote source ids, and machine ids. */
function splitSources(sources) {
  let local = false;
  const remote = [];
  const machines = [];
  for (const token of sources) {
    if (token === "local") local = true;
    else if (token.startsWith(MACHINE_PREFIX)) {
      const id = token.slice(MACHINE_PREFIX.length);
      if (id) machines.push(id);
    } else remote.push(token);
  }
  return { local, remote, machines };
}

/**
 * Filter directly on a `source` column (used when `sessions` is in the query).
 * The matching `machine_id` column is the same qualifier + `machine_id`.
 * @param {string[]|null} sources result of parseSources
 * @param {string} [col] the qualified source column (default "s.source")
 * @returns {{clause:string, params:string[]}} `clause` is "" when no filter
 */
function sourceColumnClause(sources, col = "s.source") {
  if (!sources || sources.length === 0) return { clause: "", params: [] };
  const machineCol = col.replace(/source$/, "machine_id");
  const { local, remote, machines } = splitSources(sources);
  const parts = [];
  const params = [];
  if (local) {
    parts.push(`(${col} = ? AND ${machineCol} IS NULL)`);
    params.push("local");
  }
  if (remote.length) {
    parts.push(`${col} IN (${remote.map(() => "?").join(",")})`);
    params.push(...remote);
  }
  if (machines.length) {
    parts.push(`${machineCol} IN (${machines.map(() => "?").join(",")})`);
    params.push(...machines);
  }
  if (!parts.length) return { clause: "0", params: [] }; // only malformed tokens
  return { clause: parts.length === 1 ? parts[0] : `(${parts.join(" OR ")})`, params };
}

/**
 * Whether one session row (with `source` and `machine_id`) is inside the scope.
 * @param {{source?: string|null, machine_id?: string|null}} session
 * @param {string[]|null} sources result of parseSources
 */
function sessionMatchesSources(session, sources) {
  if (!sources || sources.length === 0) return true;
  const { local, remote, machines } = splitSources(sources);
  const source = session.source || "local";
  if (session.machine_id) return machines.includes(session.machine_id);
  return (local && source === "local") || remote.includes(source);
}

/**
 * Filter by session origin when only a `session_id` column is available, via a
 * subquery against `sessions`. Lets stats/analytics/events/agents scope by
 * source with a single extra AND and no FROM/GROUP BY changes.
 * @param {string[]|null} sources result of parseSources
 * @param {string} sessionIdCol the qualified session-id column (e.g. "e.session_id")
 * @returns {{clause:string, params:string[]}} `clause` is "" when no filter
 */
function sessionIdInSourcesClause(sources, sessionIdCol) {
  if (!sources || sources.length === 0) return { clause: "", params: [] };
  const scope = sourceColumnClause(sources, "source");
  return {
    clause: `${sessionIdCol} IN (SELECT id FROM sessions WHERE ${scope.clause})`,
    params: scope.params,
  };
}

module.exports = {
  MACHINE_PREFIX,
  parseSources,
  sessionMatchesSources,
  sourceColumnClause,
  sessionIdInSourcesClause,
};
