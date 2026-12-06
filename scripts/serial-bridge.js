// Forwards readings from the Nano's USB serial port to the local dashboard API.
// Expects firmware/bitebud_usb_sensor, which prints one JSON reading per line.
// Waits for the board and reconnects automatically if the cable is unplugged.
//
//   node scripts/serial-bridge.js
//   BITEBUD_SERIAL_PORT=/dev/cu.usbmodemXXXX node scripts/serial-bridge.js
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";

const SERVER = (
  process.env.BITEBUD_SERVER_URL || `http://localhost:${process.env.BITEBUD_SERVER_PORT || 8787}`
).replace(/\/$/, "");
const RETRY_MS = 2000;

let child = null;
let waitingLogged = false;
let unknownLogged = false;
let serverDown = false;
let forwarded = 0;
let inFlight = false;
let pending = null;

function findPort() {
  if (process.env.BITEBUD_SERIAL_PORT) return process.env.BITEBUD_SERIAL_PORT;
  const name = readdirSync("/dev").find((entry) => /^(cu\.usbmodem|ttyACM)/.test(entry));
  return name ? `/dev/${name}` : null;
}

function connect() {
  const port = findPort();
  if (!port) {
    if (!waitingLogged) console.log("[serial] Waiting for the BiteBud Nano on USB...");
    waitingLogged = true;
    setTimeout(connect, RETRY_MS);
    return;
  }
  waitingLogged = false;
  console.log(`[serial] Reading ${port} -> ${SERVER}/api/readings`);

  // stty and cat share one open file descriptor, so the port settings stick.
  child = spawn("/bin/sh", ["-c", 'exec 0<"$1" && stty 115200 raw -echo && exec cat', "sh", port], {
    stdio: ["ignore", "pipe", "pipe"]
  });
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop().slice(-4096);
    for (const line of lines) handleLine(line.trim());
  });
  child.stderr.on("data", (chunk) => console.warn(`[serial] ${String(chunk).trim()}`));
  child.on("exit", () => {
    child = null;
    console.warn("[serial] Board disconnected. Reconnecting...");
    setTimeout(connect, RETRY_MS);
  });
}

function handleLine(line) {
  if (!line) return;
  let packet = null;
  try {
    packet = line.startsWith("{") ? JSON.parse(line) : null;
  } catch {}
  if (!packet || !Number.isFinite(Number(packet.raw))) {
    if (!unknownLogged) {
      console.warn(`[serial] Unrecognized output "${line.slice(0, 60)}". Upload firmware/bitebud_usb_sensor.`);
      unknownLogged = true;
    }
    return;
  }
  forward({
    deviceId: packet.deviceId || "bitebud-proto-01",
    sensorId: packet.sensorId || "front",
    raw: Number(packet.raw),
    voltage: packet.voltage
  });
}

// One request at a time; if the server falls behind, only the newest reading waits.
async function forward(reading) {
  if (inFlight) {
    pending = reading;
    return;
  }
  inFlight = true;
  try {
    const response = await fetch(`${SERVER}/api/readings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reading),
      signal: AbortSignal.timeout(2000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (serverDown) console.log("[serial] Dashboard server reachable again.");
    serverDown = false;
    forwarded += 1;
    if (forwarded % 100 === 0) console.log(`[serial] Forwarded ${forwarded} readings (latest raw ${reading.raw})`);
  } catch (error) {
    if (!serverDown) console.warn(`[serial] Dashboard server not reachable at ${SERVER} (${error.message}). Retrying...`);
    serverDown = true;
  } finally {
    inFlight = false;
    if (pending) {
      const next = pending;
      pending = null;
      forward(next);
    }
  }
}

function stop() {
  if (child) child.kill();
  process.exit(0);
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
connect();
