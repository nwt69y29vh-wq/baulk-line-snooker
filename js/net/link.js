/**
 * link.js: two phones that know the same code, and a line between them that
 * loses nothing. The notes go through several public relays at once, so that
 * one of them being down does not matter. They are sealed with a key made from
 * the code; a relay sees neither the code nor what is said.
 *
 * Every note that counts has a number, is kept until the other side has it, and
 * is handed over once and in order, even if either phone was asleep, changed
 * networks or was restarted in between.
 */
import { POOL } from "../which.js";
import { Mqtt, plain, text } from "./mqtt.js";

export const RELAYS = [
  "wss://broker.emqx.io:8084/mqtt",
  "wss://broker.hivemq.com:8884/mqtt",
  "wss://test.mosquitto.org:8081/mqtt",
  "wss://public:public@public.cloud.shiftr.io",
];
/** Letters and figures that cannot be mistaken for one another. */
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 6;
/** A new code. Those for 8-ball begin with an 8, and no others do, so that
 *  the phone it is typed into knows which game to set up. */
export const newCode = () => {
  let s = POOL ? "8" : "";
  while (s.length < CODE_LENGTH) for (const b of crypto.getRandomValues(new Uint8Array(12))) if (b < 248 && s.length < CODE_LENGTH && (s || LETTERS[b % 31] !== "8")) s += LETTERS[b % 31];
  return s;
};
export const gameOf = (code) => (code[0] === "8" ? "pool" : "snooker");
/** What somebody typed, as a code: likely slips put right. */
export const readCode = (s) =>
  s
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/[01]/g, (c) => ({ 0: "Q", 1: "J" })[c])
    .replace(/[OIL]/g, (c) => ({ O: "Q", I: "J", L: "J" })[c])
    .slice(0, CODE_LENGTH);
export const canLink = () => typeof WebSocket !== "undefined" && !!globalThis.crypto?.subtle;

const BEAT = 4000; // between signs of life
const AWAY = 13000; // without one, the other phone is away
const TICK = 500;

export class Link {
  /**
   * @param {object} o  { code, side: 0 | 1, memory, relays, heard(note), news(state) }
   *   memory: { id, peer, sent, got, out: [[n, note]] }, kept between visits
   *   heard is called for each note, once and in order, and must have it stored
   *   when it returns; news, whenever `state` changes
   */
  constructor(o) {
    Object.assign(this, o);
    const id = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
    this.memory ??= { id: id(), peer: null, sent: 0, got: 0, out: [] };
    this.lines = (o.relays ?? globalThis.baulkRelays ?? RELAYS).map((url) => ({ url, line: null, wait: 0, at: 0 }));
    this.state = "opening";
    this.seen = new Set();
    this.last = 0; // when the other side was heard
    this.spoke = 0;
    this.count = Date.now() * 8;
    this.early = new Map(); // notes that overtook another
    this.outbox = this.inbox = Promise.resolve();
    this.began = Date.now();
  }

  async open() {
    const base = await crypto.subtle.importKey("raw", text.encode(this.code), "PBKDF2", false, ["deriveBits"]);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: text.encode("baulk line snooker 1"), iterations: 60000 }, base, 384));
    this.key = await crypto.subtle.importKey("raw", bits.subarray(0, 32), "AES-GCM", false, ["encrypt", "decrypt"]);
    const room = Array.from(bits.subarray(32), (b) => b.toString(16).padStart(2, "0")).join("");
    this.topics = [`baulkline/1/${room}/a`, `baulkline/1/${room}/b`];
    if (this.closed) return;
    this._dial();
    this.timer = setInterval(() => this._tick(), TICK);
    this.wake = () => {
      if (document.hidden) {
        this.slept = Date.now();
        return this._say({ k: "p", z: 1 });
      }
      // A phone drops its connections while it sleeps, often without saying so.
      if (Date.now() - (this.slept ?? 0) > 4000) this.redial();
      else this._say({ k: "p" });
    };
    this.online = () => this.redial();
    globalThis.document?.addEventListener("visibilitychange", this.wake);
    globalThis.addEventListener?.("online", this.online);
  }

  _dial() {
    const now = Date.now();
    for (const l of this.lines) {
      if (l.line || now < l.at) continue;
      l.line = new Mqtt(l.url, {
        topic: this.topics[1 - this.side],
        open: () => {
          l.wait = 0;
          this.spoke = 0;
          this._tick();
        },
        message: (b) => this._hear(b),
        close: () => {
          l.line = null;
          l.wait = Math.min(20000, Math.max(1200, l.wait * 2));
          l.at = Date.now() + l.wait * (0.8 + 0.4 * Math.random());
          this._tick();
        },
      });
    }
  }
  /** Start all connections again. */
  redial() {
    for (const l of this.lines) {
      l.line?.close();
      l.wait = l.at = 0;
    }
    this.last = Math.min(this.last, Date.now() - AWAY + 6000);
    if (this.topics) this._dial();
  }
  get up() {
    return this.lines.some((l) => l.line?.up);
  }

  _tick() {
    if (this.closed || !this.topics) return;
    this._dial();
    const now = Date.now();
    if (this.up) {
      const waiting = this.memory.out.length;
      if (now - this.spoke > (waiting ? 1600 : BEAT)) {
        if (waiting) for (const [n, m] of this.memory.out.slice(0, 8)) this._say({ k: "m", n, m });
        else this._say({ k: "p" });
      }
      this.trouble = 0;
    } else this.trouble ||= now;
    const { peer } = this.memory;
    const heard = now - this.last < AWAY;
    this._news(!this.up ? (now - Math.max(this.trouble, this.began) > 9000 ? "blocked" : "opening") : !peer ? "alone" : heard && !this.dozing ? "together" : "away");
  }
  _news(s) {
    if (s === this.state) return;
    this.state = s;
    this.news?.(s);
  }

  /** Something that must arrive. */
  send(note) {
    const { memory } = this;
    memory.out.push([++memory.sent, note]);
    if (this.up) this._say({ k: "m", n: memory.sent, m: note });
  }
  /** Something that is only of use now. */
  whisper(note) {
    if (this.up && this.state === "together") this._say({ k: "w", m: note });
  }

  /** Sealing takes a moment, and must not change the order. */
  _say(o) {
    this.outbox = this.outbox.then(() => this._seal(o)).catch(() => {});
  }
  async _seal(o) {
    if (!this.key || !this.up) return;
    if (o.k !== "w") this.spoke = Date.now();
    const { id, peer, got, sent } = this.memory;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const body = text.encode(JSON.stringify({ ...o, c: ++this.count, i: id, to: o.to ?? peer, a: got, s: sent }));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.key, body));
    const all = new Uint8Array(12 + sealed.length);
    all.set(iv);
    all.set(sealed, 12);
    for (const l of this.lines) l.line?.send(this.topics[this.side], all);
  }

  _hear(bytes) {
    this.inbox = this.inbox.then(() => this._open(bytes)).catch((e) => console.warn("A note was lost:", e));
  }
  async _open(bytes) {
    let o;
    try {
      o = JSON.parse(plain.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, this.key, bytes.subarray(12))));
    } catch {
      return; // not for us
    }
    if (this.closed || !o || typeof o.i !== "string") return;
    // The same note comes by every relay.
    const name = `${o.i}${o.c}`;
    if (this.seen.has(name)) return;
    this.seen.add(name);
    if (this.seen.size > 400) this.seen = new Set([...this.seen].slice(200));
    const { memory } = this;
    if (o.k === "full") {
      if (o.to === memory.id && !memory.peer) this.news?.("full");
      return;
    }
    if (memory.peer && o.i !== memory.peer) {
      // The match belongs to two. But if the other one has been silent and
      // somebody greets us with the code, it is they, on another page or phone.
      if (this.side || o.k !== "m" || o.n !== 1 || Date.now() - this.last < AWAY) return void this._say({ k: "full", to: o.i });
      Object.assign(memory, { peer: o.i, sent: 0, got: 0, out: [] });
      this.early.clear();
    }
    if (o.to && o.to !== memory.id) {
      if (!memory.peer) this.news?.("full");
      return;
    }
    if (!memory.peer) {
      memory.peer = o.i;
      this.keep?.();
    }
    this.last = Date.now();
    const was = this.dozing;
    this.dozing = o.z === 1;
    if (was && !this.dozing) this.spoke = 0;
    /* what they have by now */
    const before = memory.out.length;
    memory.out = memory.out.filter(([n]) => n > o.a);
    if (memory.out.length !== before) this.keep?.();
    /* what they have to tell */
    if (o.k === "m") {
      if (o.n > memory.got && o.n < memory.got + 60) this.early.set(o.n, o.m);
      while (this.early.has(memory.got + 1)) {
        const m = this.early.get(++memory.got);
        this.early.delete(memory.got);
        this.heard(m);
      }
      // One answer for several that come together.
      this.reply ??= setTimeout(() => ((this.reply = null), this._say({ k: "p" })), 40);
    } else if (o.k === "w") this.overheard?.(o.m);
    else if (o.s > memory.got && Date.now() - this.spoke > 700) this._say({ k: "p" });
    this._tick();
  }

  close() {
    if (this.closed) return;
    this._say({ k: "p", z: 1 });
    clearInterval(this.timer);
    clearTimeout(this.reply);
    globalThis.document?.removeEventListener("visibilitychange", this.wake);
    globalThis.removeEventListener?.("online", this.online);
    // Time for the last word to go out.
    setTimeout(() => {
      this.closed = true;
      for (const l of this.lines) l.line?.close();
    }, 400);
  }
}
