/**
 * mqtt.js: as much of the MQTT 3.1.1 protocol as two phones need to pass each
 * other notes through a public relay, over a secure WebSocket.
 */
const text = new TextEncoder();
const plain = new TextDecoder();

const str = (s) => {
  const b = text.encode(s);
  return [b.length >> 8, b.length & 255, ...b];
};
function packet(first, ...parts) {
  const long = parts.reduce((n, p) => n + p.length, 0);
  const size = [];
  let n = long;
  do {
    size.push((n % 128) | (n > 127 ? 128 : 0));
    n = Math.floor(n / 128);
  } while (n);
  const out = new Uint8Array(1 + size.length + long);
  out.set([first, ...size]);
  let at = 1 + size.length;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const PING = 20000;
const PATIENCE = 9000;

/** One connection to one relay. It does not come back by itself (link.js). */
export class Mqtt {
  /**
   * @param {string} url  may carry a name and password
   * @param {object} on   { topic, open(), message(bytes), close() }
   */
  constructor(url, on) {
    this.on = on;
    this.up = false;
    this.rest = new Uint8Array(0);
    const u = new URL(url);
    const [user, pass] = [u.username, u.password];
    u.username = u.password = "";
    const ws = (this.ws = new WebSocket(u.href, "mqtt"));
    ws.binaryType = "arraybuffer";
    this.late = setTimeout(() => this.close(), PATIENCE);
    ws.onopen = () => {
      const id = `bl${Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => (b % 36).toString(36)).join("")}`;
      const flags = 2 | (user ? 128 : 0) | (pass ? 64 : 0);
      ws.send(packet(0x10, str("MQTT"), [4, flags, 0, 60], str(id), user ? str(user) : [], pass ? str(pass) : []));
    };
    ws.onmessage = (e) => this._read(new Uint8Array(e.data));
    ws.onclose = ws.onerror = () => this.close();
  }

  /** Packets may arrive in pieces, or several at once. */
  _read(data) {
    let b = data;
    if (this.rest.length) {
      b = new Uint8Array(this.rest.length + data.length);
      b.set(this.rest);
      b.set(data, this.rest.length);
    }
    let at = 0;
    while (at + 2 <= b.length) {
      let [size, shift, i] = [0, 0, at + 1];
      while (i < b.length && b[i] & 128 && shift < 21) (size |= (b[i++] & 127) << shift), (shift += 7);
      if (i >= b.length) break;
      size |= b[i++] << shift;
      if (size > 1 << 18) return this.close();
      if (i + size > b.length) break;
      this._packet(b[at], b.subarray(i, i + size));
      at = i + size;
    }
    this.rest = b.slice(at);
  }
  _packet(first, b) {
    const kind = first >> 4;
    if (kind === 2) {
      if (b[1]) return this.close();
      this.ws.send(packet(0x82, [0, 1], str(this.on.topic), [0]));
    } else if (kind === 9) {
      if (b[2] > 2) return this.close();
      clearTimeout(this.late);
      this.up = true;
      this.beat = setInterval(() => {
        this.ws.send(packet(0xc0));
        this.late ||= setTimeout(() => this.close(), PATIENCE);
      }, PING);
      this.late = 0;
      this.on.open?.();
    } else if (kind === 13) {
      clearTimeout(this.late);
      this.late = 0;
    } else if (kind === 3) {
      const from = 2 + (b[0] << 8) + b[1] + (first & 6 ? 2 : 0);
      this.on.message?.(b.slice(from));
    }
  }

  send(topic, bytes) {
    if (this.up && this.ws.readyState === 1) this.ws.send(packet(0x30, str(topic), bytes));
  }
  close() {
    if (this.done) return;
    this.done = true;
    this.up = false;
    clearTimeout(this.late);
    clearInterval(this.beat);
    this.ws.onopen = this.ws.onmessage = this.ws.onclose = this.ws.onerror = null;
    try {
      this.ws.close();
    } catch {
      /* it never opened */
    }
    this.on.close?.();
  }
}
export { plain, text };
