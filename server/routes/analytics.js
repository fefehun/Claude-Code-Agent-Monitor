/**
 * @file Express router for analytics endpoints, providing aggregated statistics on token usage, tool usage, daily events/sessions, agent types, and more. It queries the database for various metrics and returns them in a structured JSON format for frontend consumption.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { Router } = require("express");
const { readAnalytics } = require("../db");
const { parseSources } = require("../lib/source-filter");
const { parseProviders } = require("../lib/provider-filter");

const { calculateProviderCost } = require("./pricing");

const router = Router();

/**
 * Analytics responses are reused for a few seconds per scope: several clients
 * (dashboard tabs, every machine's VS Code extension) poll this endpoint, and
 * each computation scans the events table. Concurrent identical requests also
 * share one read in the query worker.
 */
const RESPONSE_TTL_MS = 5000;
const responseCache = new Map();

function buildResponse(rows) {
  const {
    tokenTotals,
    toolUsage,
    dailyEvents,
    dailySessions,
    agentTypes,
    overview,
    agentsByStatus,
    sessionsByStatus,
    totalSubagents,
    eventTypes,
    avgEvents,
    tokenUsage,
    pricing,
  } = rows;
  // Each bucket is priced at the rate effective when the owning session started
  // (date-effective promo rates, e.g. Sonnet 5 intro).
  const totalCost = calculateProviderCost(
    tokenUsage,
    pricing.rules,
    pricing.gptRules,
    pricing.cursorRules
  ).total_cost;
  return {
    tokens: {
      total_input: tokenTotals?.total_input ?? 0,
      total_output: tokenTotals?.total_output ?? 0,
      total_cache_read: tokenTotals?.total_cache_read ?? 0,
      total_cache_write: tokenTotals?.total_cache_write ?? 0,
    },
    total_cost: totalCost,
    tool_usage: toolUsage,
    daily_events: dailyEvents,
    daily_sessions: dailySessions,
    agent_types: agentTypes,
    event_types: eventTypes,
    avg_events_per_session: avgEvents?.avg ?? 0,
    total_subagents: totalSubagents?.count ?? 0,
    overview,
    agents_by_status: Object.fromEntries(agentsByStatus.map((r) => [r.status, r.count])),
    sessions_by_status: Object.fromEntries(sessionsByStatus.map((r) => [r.status, r.count])),
  };
}

router.get("/", async (req, res, next) => {
  // Client sends tz_offset (minutes from getTimezoneOffset(), e.g. 420 for PDT)
  // Negate it to get the SQLite modifier: 420 → '-420 minutes'
  const rawOffset = parseInt(req.query.tz_offset, 10);
  const tzModifier = Number.isFinite(rawOffset) ? `${-rawOffset} minutes` : "+0 minutes";
  // Data-scope: restrict every metric to a subset of source machines when the
  // user has chosen one.
  const sources = parseSources(req);
  const providers = parseProviders(req);
  const key = JSON.stringify([sources, providers, tzModifier]);
  const now = Date.now();
  const cached = responseCache.get(key);
  if (cached && now - cached.at < RESPONSE_TTL_MS) return res.json(cached.body);
  try {
    const body = buildResponse(await readAnalytics({ sources, providers, tzModifier }));
    if (responseCache.size >= 32) responseCache.delete(responseCache.keys().next().value);
    responseCache.set(key, { at: Date.now(), body });
    if (!res.destroyed) res.json(body);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
