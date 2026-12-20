/**
 * @file Read side of GET /api/analytics, shared by the HTTP thread (in-memory
 * databases, tests) and the read-only query worker (production). The
 * aggregates scan the whole events table; on a large history (hundreds of
 * thousands of events) one scoped read took ~4 s, and running it on the HTTP
 * thread stalled every other request — health checks, hooks, agents — which
 * made clients flap offline. Only plain rows leave this module; pricing is
 * applied by the route.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const scoped = require("./scoped-stats");

/** Unscoped analytics SQL (also used for the prepared statements in db.js). */
const SQL = {
  tokenTotals: `
    SELECT
      COALESCE(SUM(input_tokens + baseline_input), 0) as total_input,
      COALESCE(SUM(output_tokens + baseline_output), 0) as total_output,
      COALESCE(SUM(cache_read_tokens + baseline_cache_read), 0) as total_cache_read,
      COALESCE(SUM(cache_write_tokens + baseline_cache_write), 0) as total_cache_write,
      COALESCE(SUM(cache_write_1h_tokens + baseline_cache_write_1h), 0) as total_cache_write_1h,
      COALESCE(SUM(web_search_requests + baseline_web_search), 0) as total_web_search,
      COALESCE(SUM(web_fetch_requests + baseline_web_fetch), 0) as total_web_fetch,
      COALESCE(SUM(code_execution_requests + baseline_code_execution), 0) as total_code_execution
    FROM token_usage
  `,
  toolUsageCounts: `
    SELECT tool_name, COUNT(*) as count
    FROM events
    WHERE tool_name IS NOT NULL
    GROUP BY tool_name
    ORDER BY count DESC
    LIMIT 20
  `,
  // Accept a timezone modifier (e.g. '-420 minutes') so GROUP BY uses local dates
  dailyEventCounts: `
    SELECT DATE(created_at, ?) as date, COUNT(*) as count
    FROM events
    WHERE created_at >= DATE('now', '-365 days')
    GROUP BY 1
    ORDER BY date ASC
  `,
  dailySessionCounts: `
    SELECT DATE(started_at, ?) as date, COUNT(*) as count
    FROM sessions
    WHERE started_at >= DATE('now', '-365 days')
    GROUP BY 1
    ORDER BY date ASC
  `,
  agentTypeDistribution: `
    SELECT subagent_type, COUNT(*) as count
    FROM agents
    WHERE type = 'subagent' AND subagent_type IS NOT NULL
    GROUP BY subagent_type
    ORDER BY count DESC
  `,
  totalSubagentCount: "SELECT COUNT(*) as count FROM agents WHERE type = 'subagent'",
  eventTypeCounts: `
    SELECT event_type, COUNT(*) as count
    FROM events
    GROUP BY event_type
    ORDER BY count DESC
  `,
  avgEventsPerSession: `
    SELECT ROUND(CAST(COUNT(*) AS REAL) / MAX(1, (SELECT COUNT(*) FROM sessions)), 1) as avg
    FROM events
  `,
  agentStatusCounts: "SELECT status, COUNT(*) as count FROM agents GROUP BY status",
  sessionStatusCounts: "SELECT status, COUNT(*) as count FROM sessions GROUP BY status",
  tokenUsageWithDate:
    "SELECT tu.*, s.provider, DATE(s.started_at) as date FROM token_usage tu JOIN sessions s ON s.id = tu.session_id",
};

/**
 * Every analytics aggregate as plain rows, in one read (the caller wraps it
 * in a transaction for a consistent snapshot).
 * @param {import("better-sqlite3").Database} db
 * @param {{sources: string[]|null, providers: string[]|null, tzModifier: string}} query
 */
function analyticsRows(db, { sources = null, providers = null, tzModifier = "+0 minutes" }) {
  const isScoped = !!sources || !!providers;
  const get = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  return {
    tokenTotals: isScoped ? scoped.tokenTotals(db, sources, providers) : get(SQL.tokenTotals),
    toolUsage: isScoped ? scoped.toolUsageCounts(db, sources, providers) : all(SQL.toolUsageCounts),
    dailyEvents: isScoped
      ? scoped.dailyEventCounts(db, sources, providers, tzModifier)
      : all(SQL.dailyEventCounts, tzModifier),
    dailySessions: isScoped
      ? scoped.dailySessionCounts(db, sources, providers, tzModifier)
      : all(SQL.dailySessionCounts, tzModifier),
    agentTypes: isScoped
      ? scoped.agentTypeDistribution(db, sources, providers)
      : all(SQL.agentTypeDistribution),
    overview: isScoped
      ? scoped.statsOverview(db, sources, providers)
      : get(scoped.globalStatsSql(db)),
    agentsByStatus: isScoped
      ? scoped.agentStatusCounts(db, sources, providers)
      : all(SQL.agentStatusCounts),
    sessionsByStatus: isScoped
      ? scoped.sessionStatusCounts(db, sources, providers)
      : all(SQL.sessionStatusCounts),
    totalSubagents: isScoped
      ? scoped.totalSubagentCount(db, sources, providers)
      : get(SQL.totalSubagentCount),
    eventTypes: isScoped
      ? scoped.eventTypeCounts(db, sources, providers)
      : all(SQL.eventTypeCounts),
    avgEvents: isScoped
      ? scoped.avgEventsPerSession(db, sources, providers)
      : get(SQL.avgEventsPerSession),
    tokenUsage: isScoped
      ? scoped.scopedTokenUsageWithDate(db, sources, providers)
      : all(SQL.tokenUsageWithDate),
    pricing: {
      rules: all("SELECT * FROM model_pricing ORDER BY display_name ASC"),
      gptRules: all("SELECT * FROM gpt_model_pricing ORDER BY display_name ASC"),
      cursorRules: all("SELECT * FROM cursor_model_pricing ORDER BY display_name ASC"),
    },
  };
}

module.exports = { SQL, analyticsRows };
