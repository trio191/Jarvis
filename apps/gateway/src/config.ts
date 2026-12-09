import "dotenv/config";
import path from "node:path";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (see .env.example)`);
  return value;
}

export function loadConfig() {
  return {
    port: Number(process.env.PORT ?? 4000),
    host: process.env.HOST ?? "0.0.0.0",
    secret: required("GATEWAY_SECRET"),
    webUrl: required("WEB_URL").replace(/\/$/, ""),
    authDir: path.resolve(process.env.AUTH_DIR ?? "./auth_sessions"),
    logLevel: process.env.LOG_LEVEL ?? "info",
  };
}

export type Config = ReturnType<typeof loadConfig>;
