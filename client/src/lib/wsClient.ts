import { MatchWsEvent, WsConnectionStatus } from '../types';

export interface MatchWsClientOptions {
  matchId: string;
  initialSince: number;
  onEvent: (event: MatchWsEvent) => void;
  onStatusChange: (status: WsConnectionStatus) => void;
  onSeqUpdate: (seq: number) => void;
}

const STORAGE_PREFIX = 'krikbuzz_last_seq_';

export function readStoredSeq(matchId: string): number {
  try {
    const raw = sessionStorage.getItem(`${STORAGE_PREFIX}${matchId}`);
    if (raw && /^\d+$/.test(raw)) {
      const parsed = Number(raw);
      return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
    }
  } catch {
    // Ignore storage access errors (private browsing / restricted iframes).
  }
  return 0;
}

export function writeStoredSeq(matchId: string, seq: number): void {
  try {
    sessionStorage.setItem(`${STORAGE_PREFIX}${matchId}`, String(seq));
  } catch {
    // Ignore storage access errors.
  }
}

/**
 * Resilient native WebSocket client for /ws?matchId=<id>&since=<seq>.
 * - Persists lastSeq in memory and sessionStorage for gap-free replay across drops.
 * - Drops duplicate balls where event.seq <= lastSeq.
 * - Reconnects automatically with exponential backoff + jitter (250ms -> 5s max).
 */
export class MatchWsClient {
  private readonly matchId: string;
  private readonly onEvent: (event: MatchWsEvent) => void;
  private readonly onStatusChange: (status: WsConnectionStatus) => void;
  private readonly onSeqUpdate: (seq: number) => void;

  private ws: WebSocket | null = null;
  private lastSeq: number;
  private currentStatus: WsConnectionStatus | null = null;
  private stopped = false;
  private hasConnectedOnce = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private readonly handleOnline = () => {
    if (this.stopped) return;
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      this.reconnectAttempts = 0;
      this.connect();
    } else if (this.ws.readyState === WebSocket.OPEN) {
      // Browser fired offline->online while the existing socket stayed open.
      // Restore LIVE status and send a lightweight ping to confirm liveness.
      this.setStatus('live');
      try {
        this.ws.send('ping');
      } catch {
        this.reconnectAttempts = 0;
        this.ws.close();
      }
    }
  };
  private readonly handleOffline = () => {
    if (!this.stopped) {
      this.setStatus('offline');
    }
  };

  private setStatus(status: WsConnectionStatus): void {
    if (this.currentStatus === status) return;
    this.currentStatus = status;
    this.onStatusChange(status);
  }

  constructor(options: MatchWsClientOptions) {
    this.matchId = options.matchId;
    this.lastSeq = Math.max(0, options.initialSince);
    this.onEvent = options.onEvent;
    this.onStatusChange = options.onStatusChange;
    this.onSeqUpdate = options.onSeqUpdate;
  }

  public start(): void {
    this.stopped = false;
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
    this.connect();
  }

  public stop(): void {
    this.stopped = true;
    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      this.ws.close(1000, 'Client unmounted');
      this.ws = null;
    }
  }

  public advanceSeq(seq: number): void {
    if (seq > this.lastSeq) {
      this.lastSeq = seq;
      writeStoredSeq(this.matchId, seq);
      this.onSeqUpdate(seq);
    }
  }

  private buildUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({
      matchId: this.matchId,
      since: String(this.lastSeq),
    });
    return `${protocol}//${window.location.host}/ws?${params.toString()}`;
  }

  private connect(): void {
    if (this.stopped) return;

    if (!navigator.onLine) {
      this.setStatus('offline');
      this.scheduleReconnect();
      return;
    }

    this.setStatus(this.hasConnectedOnce ? 'reconnecting' : 'connecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(this.buildUrl());
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      if (this.stopped || this.ws !== socket) return;
      this.hasConnectedOnce = true;
      this.reconnectAttempts = 0;
      this.setStatus('live');

      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
      }
      this.pingTimer = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send('ping');
        }
      }, 25_000);
    };

    socket.onmessage = (evt) => {
      if (this.stopped || this.ws !== socket) return;
      let parsed: MatchWsEvent;
      try {
        parsed = JSON.parse(String(evt.data)) as MatchWsEvent;
      } catch {
        return;
      }

      if (parsed.type === 'pong') {
        if (this.currentStatus !== 'live' && navigator.onLine) {
          this.setStatus('live');
        }
        return;
      }

      if (this.currentStatus !== 'live' && navigator.onLine) {
        this.setStatus('live');
      }

      if (parsed.type === 'ball') {
        if (parsed.seq <= this.lastSeq) {
          return; // Deduplicate replay/live overlap.
        }
        this.lastSeq = parsed.seq;
        writeStoredSeq(this.matchId, parsed.seq);
        this.onSeqUpdate(parsed.seq);
      }

      this.onEvent(parsed);
    };

    socket.onerror = () => {
      // onclose will always follow and trigger backoff reconnect.
    };

    socket.onclose = () => {
      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (this.stopped || this.ws !== socket) return;
      this.ws = null;
      this.setStatus(navigator.onLine ? 'reconnecting' : 'offline');
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer !== null) return;
    const baseDelay = Math.min(5_000, 250 * 2 ** this.reconnectAttempts);
    const jitter = Math.floor(Math.random() * 200);
    this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 6);

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, baseDelay + jitter);
  }
}
