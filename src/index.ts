import { loadConfig } from "./config.js";
import { openDatabase } from "./db/index.js";
import { createGatewayServer } from "./gateway/server.js";
import { SqliteRuntime } from "./runtime/sqlite-runtime.js";

const config = loadConfig();
const database = openDatabase(config.databasePath);
const runtime = new SqliteRuntime(database, config);
const server = createGatewayServer(config, runtime);

server.listen(config.port, config.host, () => {
  console.log(`CloseRouter listening on http://${config.host}:${config.port}`);
});

function shutdown(signal: string): void {
  console.log(`Received ${signal}; shutting down`);
  server.close(() => {
    database.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
