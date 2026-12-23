/**
 * @file Computes the Workflows page aggregates in a worker thread on its own
 * read-only connection, so the HTTP thread keeps answering meanwhile. One
 * computation per worker; the connection is closed before the result is sent.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { parentPort, workerData } = require("node:worker_threads");
const { computeWorkflowData } = require("./workflow-intelligence");

let Database;
try {
  Database = require("better-sqlite3");
  new Database(":memory:").close();
} catch {
  Database = require("../compat-sqlite");
}

let result;
try {
  const db = new Database(workerData.dbPath, { readonly: true, fileMustExist: true });
  try {
    result = { data: computeWorkflowData(db, workerData.scope) };
  } finally {
    db.close();
  }
} catch (err) {
  result = { error: err.message };
}
parentPort.postMessage(result);
