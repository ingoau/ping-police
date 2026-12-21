import { env } from "@/env";
import { App } from "slack.ts";

const token = env.SLACK_TOKEN;
const appToken = env.SLACK_APP_TOKEN!;

const websocketUrl = new URL("wss://wss-primary.slack.com/");
websocketUrl.searchParams.set("token", env.SLACK_SELFBOT_XOXC || "");

export function createClients() {
  const app = new App({
    token,
    receiver: { type: "socket", appToken },
  });

  return { app };
}

const IDLE_MS = 30_000;
const TIMEOUT_MS = 15_000;

function openSelfbotSocket() {
  return new WebSocket(websocketUrl.toString(), {
    headers: {
      Cookie: `d=${env.SLACK_SELFBOT_XOXD}`,
    },
  });
}

export function createSelfbotSocket(
  onConnect: (socket: WebSocket) => void,
  openSocket = openSelfbotSocket,
) {
  let attempt = 0;

  const connect = () => {
    const socket = openSocket();
    let retired = false;
    let pingId = 0;
    let timer = setTimeout(() => reconnect("connection timed out"), TIMEOUT_MS);

    // A stalled socket may never emit close. Schedule the retry ourselves,
    // and ignore any later error/close events from this particular socket.
    function reconnect(reason: string) {
      if (retired) return;
      retired = true;
      clearTimeout(timer);

      const delay = Math.min(1_000 * 2 ** attempt++, 30_000);
      console.error(`[selfbot] ${reason}; retrying in ${delay}ms`);
      setTimeout(connect, delay);
      if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
    }

    function ping() {
      timer = setTimeout(() => reconnect("heartbeat timed out"), TIMEOUT_MS);
      try {
        socket.send(JSON.stringify({ type: "ping", id: ++pingId }));
      } catch {
        reconnect("failed to send heartbeat");
      }
    }

    // Any incoming Slack event, including a pong, proves the stream is alive.
    function markActive() {
      if (retired) return;
      clearTimeout(timer);
      timer = setTimeout(ping, IDLE_MS);
    }

    onConnect(socket);

    socket.addEventListener("open", () => {
      if (retired) return;
      attempt = 0;
      markActive();
      console.log("[selfbot] connected");
    });
    socket.addEventListener("message", markActive);
    socket.addEventListener("error", () => reconnect("websocket error"));
    socket.addEventListener("close", () => reconnect("disconnected"));
  };

  connect();
}
