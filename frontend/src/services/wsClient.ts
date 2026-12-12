import type { ClientWsMessage, ServerWsMessage } from "../types/protocol";

export type WsConnectionState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting";

type MessageHandler<T extends ServerWsMessage["type"]> = (
  msg: Extract<ServerWsMessage, { type: T }>
) => void;

export class WsClient {
  private ws: WebSocket | null = null;
  private token: string | null = null;
  private roomCode = "MAIN";
  private roomToken: string | null = null;
  private intentionalClose = false;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private state: WsConnectionState = "disconnected";

  private messageHandlers = new Map<
    ServerWsMessage["type"],
    Set<(msg: ServerWsMessage) => void>
  >();
  private stateHandlers = new Set<(state: WsConnectionState) => void>();

  connect(token: string, roomCode = "MAIN", roomToken: string | null = null): void {
    this.token = token;
    this.roomCode = roomCode || "MAIN";
    this.roomToken = roomToken;
    this.intentionalClose = false;
    this.reconnectAttempt = 0;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.openSocket();
  }

  disconnect(): void {
    this.intentionalClose = true;
    this.token = null;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close(1000, "client disconnect");
      this.ws = null;
    }
    this.setState("disconnected");
  }

  getState(): WsConnectionState {
    return this.state;
  }

  onStateChange(handler: (state: WsConnectionState) => void): () => void {
    this.stateHandlers.add(handler);
    handler(this.state);
    return () => {
      this.stateHandlers.delete(handler);
    };
  }

  on<T extends ServerWsMessage["type"]>(
    type: T,
    handler: MessageHandler<T>
  ): () => void {
    let set = this.messageHandlers.get(type);
    if (!set) {
      set = new Set();
      this.messageHandlers.set(type, set);
    }
    const wrapped = handler as (msg: ServerWsMessage) => void;
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  }

  send(msg: ClientWsMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  private openSocket(): void {
    if (!this.token) return;
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      if (
        this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING
      ) {
        this.ws.close();
      }
    }

    this.setState(this.reconnectAttempt === 0 ? "connecting" : "reconnecting");

    const explicitWsBase = (
      (import.meta.env.VITE_WS_BASE as string | undefined) || ""
    )
      .trim()
      .replace(/\/+$/, "");
    const apiBase = (
      (import.meta.env.VITE_API_BASE as string | undefined) || ""
    )
      .trim()
      .replace(/\/+$/, "");

    let wsOrigin: string;
    if (explicitWsBase) {
      wsOrigin = explicitWsBase;
    } else if (apiBase) {
      wsOrigin = apiBase.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
    } else {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      wsOrigin = `${protocol}//${window.location.host}`;
    }

    const qs = new URLSearchParams({
      token: this.token,
      room: this.roomCode,
    });
    if (this.roomToken) {
      qs.set("room_token", this.roomToken);
    }
    const url = `${wsOrigin}/ws?${qs.toString()}`;
    const socket = new WebSocket(url);
    this.ws = socket;

    socket.onopen = () => {
      this.reconnectAttempt = 0;
      this.setState("connected");
    };

    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      try {
        const parsed = JSON.parse(event.data) as ServerWsMessage;
        if (!parsed || typeof parsed.type !== "string") return;
        const handlers = this.messageHandlers.get(parsed.type);
        if (handlers) {
          for (const handler of handlers) {
            handler(parsed);
          }
        }
      } catch (err) {
        console.warn("Invalid WS message payload", err);
      }
    };

    socket.onclose = () => {
      this.ws = null;
      if (this.intentionalClose || !this.token) {
        this.setState("disconnected");
        return;
      }
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      // onclose will trigger reconnection cleanly
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.setState("reconnecting");
    const delayMs = Math.min(15000, 1000 * Math.pow(2, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionalClose && this.token) {
        this.openSocket();
      }
    }, delayMs);
  }

  private setState(next: WsConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    for (const handler of this.stateHandlers) {
      handler(next);
    }
  }
}
