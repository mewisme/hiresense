import type { ClientTransport, ClientTransportHandlers, RealtimeClientFrame } from './types';

const MAX_INBOUND_BYTES = 64 * 1024;

export function createWebSocketTransport(url: string): ClientTransport {
  let socket: WebSocket | null = null;

  return {
    connect(handlers: ClientTransportHandlers) {
      const ws = new WebSocket(url);
      socket = ws;
      let closed = false;
      const finish = (code: number, reason: string) => {
        if (closed) return;
        closed = true;
        if (socket === ws) socket = null;
        handlers.onClose({ code, reason });
      };
      ws.onopen = () => {
        if (socket === ws) handlers.onOpen();
      };
      ws.onmessage = (event) => {
        if (socket !== ws || typeof event.data !== 'string') return;
        if (event.data.length > MAX_INBOUND_BYTES) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          return;
        }
        handlers.onMessage(parsed);
      };
      ws.onerror = () => {
        // Browsers give no detail and always follow with close; nothing to surface.
      };
      ws.onclose = (event) => finish(event.code, event.reason);
    },
    send(frame: RealtimeClientFrame) {
      if (!socket || socket.readyState !== WebSocket.OPEN) return false;
      try {
        socket.send(JSON.stringify(frame));
        return true;
      } catch {
        return false;
      }
    },
    close(code = 1000, reason = '') {
      const ws = socket;
      if (!ws) return;
      socket = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close(code, reason);
      } catch {
        // Already closing.
      }
    },
  };
}
