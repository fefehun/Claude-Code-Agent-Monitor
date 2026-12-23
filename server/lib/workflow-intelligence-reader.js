/**
 * @file Serves the Workflows page aggregates without stalling the server. They
 * are computed in a worker thread (they take close to a minute on a database
 * with half a million events) and kept per scope. A result stays valid while
 * the database is unchanged; after a change it is served for up to a minute
 * while a new one is computed in the background, so a page that reloads on
 * every live event cannot keep a CPU busy. An in-memory
 * database is computed on the spot: a worker cannot open it.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { Worker } = require("node:worker_threads");
const { db, DB_PATH } = require("../db");
const { databaseGeneration } = require("./readonly-query");
const { computeWorkflowData } = require("./workflow-intelligence");

const WORKER_TIMEOUT_MS = 5 * 60_000;
const MAX_SCOPES = 32;

/** scope key → { generation, at, data } */
const results = new Map();
/** scope key → promise of the computation in progress */
const running = new Map();

let maxAge = 60_000;
const maxAgeMs = () => maxAge;

/** Tests: 0 makes every request wait for a result of the current data. */
function setMaxAgeMs(ms) {
  maxAge = ms;
}

function computeInWorker(scope) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(require.resolve("./workflow-intelligence-worker.js"), {
      workerData: { dbPath: DB_PATH, scope },
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error("workflow statistics took too long"));
    }, WORKER_TIMEOUT_MS);
    worker.once("message", (msg) => {
      clearTimeout(timer);
      if (msg.error) reject(new Error(msg.error));
      else resolve(msg.data);
    });
    worker.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    worker.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`workflow statistics worker exited (${code})`));
    });
  });
}

function refresh(key, scope) {
  if (running.has(key)) return running.get(key);
  const generation = databaseGeneration(db);
  const job = computeInWorker(scope)
    .then((data) => {
      results.delete(key);
      results.set(key, { generation, at: Date.now(), data });
      while (results.size > MAX_SCOPES) results.delete(results.keys().next().value);
      return data;
    })
    .finally(() => running.delete(key));
  running.set(key, job);
  return job;
}

/** The Workflows page data for a scope `{ status, providers, sources }`. */
async function workflowData(scope) {
  if (DB_PATH === ":memory:") return computeWorkflowData(db, scope);
  const key = JSON.stringify(scope);
  const cached = results.get(key);
  if (cached && cached.generation === databaseGeneration(db)) return cached.data;
  if (cached && maxAgeMs() > 0) {
    if (Date.now() - cached.at >= maxAgeMs()) {
      refresh(key, scope).catch((err) =>
        console.warn(`[workflows] statistics refresh failed: ${err.message}`)
      );
    }
    return cached.data;
  }
  return refresh(key, scope);
}

module.exports = { setMaxAgeMs, workflowData };
