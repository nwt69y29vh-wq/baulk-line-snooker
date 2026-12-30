/**
 * lobby.js: making and joining a match between two phones, and saying how the
 * line between them is.
 */
import { CAST } from "./cast.js";
import { Online, canLink, dropMatch, gameOf, keptMatch, readCode, CODE_LENGTH } from "./net/online.js";
import { arrived, GAME, POOL, switchTo } from "./which.js";

const $ = (id) => document.getElementById(id);
/** A copy of the game that was opened from disk has no address to send. */
const WEB = location.protocol.startsWith("http");
const spaced = (c) => `${c.slice(0, 3)} ${c.slice(3)}`.trim();

export class Lobby {
  constructor(ui) {
    this.ui = ui;
    this.net = null;
    const s = ui.settings;
    const name = $("me");
    name.value = s.me;
    name.oninput = () => ((s.me = name.value.trim()), ui.save());
    $("m-join").onclick = () => this.join();
    $("m-rejoin").onclick = () => this.rejoin();
    $("lob-back").onclick = () => this.close(true);
    $("lob-share").onclick = () => this._share();
    $("lob-copy").onclick = () => this._copy();
    const code = $("lob-in");
    code.oninput = () => {
      const c = readCode(code.value);
      code.value = spaced(c);
      $("lob-go").disabled = c.length < CODE_LENGTH;
    };
    $("lob-join").onsubmit = (e) => {
      e.preventDefault();
      const c = readCode(code.value);
      if (c.length === CODE_LENGTH) this._enter(c);
    };
    // Sent here by a friend, or cut off in the middle of a match.
    this.asked = readCode(new URLSearchParams(location.search).get("join") ?? "");
    if (this.asked || keptMatch()) s.mode = "online";
    // Sent over from the other game, to carry on with what was asked there.
    this.then = arrived();
  }

  /** The buttons under the tiles. */
  menu(on) {
    const kept = on && keptMatch();
    $("m-join").hidden = !on;
    $("m-rejoin").hidden = !kept;
    if (kept) $("m-rejoin").textContent = `Back to ${kept.name}`;
    $("m-rejoin").className = kept ? "go" : "";
    $("m-start").classList.toggle("go", !kept);
    // Three buttons have to fit where there are two.
    if (on) $("m-start").textContent = kept ? "New match" : "Create a match";
    $("m-join").textContent = kept ? "Join" : "Join with a code";
    $("me").placeholder = CAST[this.ui.settings.who]?.name ?? "Name";
    if (this.then) {
      const { do: what, code } = this.then;
      this.then = null;
      setTimeout(() => (what === "rejoin" ? this.rejoin() : what === "join" && (this.join(code), this._enter(code))), 0);
    }
    if (on && this.asked) {
      const c = this.asked;
      this.asked = "";
      history.replaceState(null, "", location.pathname);
      setTimeout(() => this.join(c), 0);
    }
  }

  _open(title, made) {
    $("lob-title").textContent = title;
    $("lob-made").hidden = !made;
    $("lob-join").hidden = made;
    $("lobby").hidden = false;
    if (!canLink()) this._say("Online play works from the game's web address, not from a downloaded copy.");
  }
  _say(text) {
    $("lob-say").textContent = text;
  }
  /** @param {boolean} away  and give up on whatever was being set up */
  close(away) {
    $("lobby").hidden = true;
    if (away && this.net) {
      this.net.leave(true);
      this.net = null;
    }
  }

  create() {
    this._open("Send this code to your friend", true);
    if (!canLink()) return ($("lob-made").hidden = true);
    dropMatch();
    this._begin();
    this.net.terms = { bestOf: this.ui.settings.bestOf };
    this.code = this.net.create();
    $("lob-code").textContent = spaced(this.code);
    $("lob-share").hidden = !navigator.share;
    $("lob-copy").className = navigator.share ? "" : "go";
    $("lob-copy").textContent = WEB ? "Copy link" : "Copy code";
  }
  join(code = "") {
    this._open("Join a match", false);
    $("lob-in").value = spaced(code);
    $("lob-go").disabled = code.length < CODE_LENGTH || !canLink();
    if (canLink()) this._say(code ? "Your friend is waiting for you." : "Type the code your friend has sent you.");
    if (!code) $("lob-in").focus();
  }
  _enter(code) {
    $("lob-in").blur();
    this.net?.leave(true);
    dropMatch();
    // The code says which game it is for.
    if (gameOf(code) !== GAME) {
      this._say(`This one is for ${POOL ? "snooker" : "8-ball"}. Setting up the table…`);
      return switchTo(gameOf(code), { do: "join", code });
    }
    this.ui.sound.unlock();
    this._begin();
    this.net.join(code);
    $("lob-go").disabled = true;
  }
  rejoin() {
    const kept = keptMatch();
    if (kept && kept.game !== GAME) return switchTo(kept.game, { do: "rejoin" });
    this.ui.sound.unlock();
    this._begin();
    this.ui.leaveMenu();
    if (!this.net.rejoin()) return this.ui.toMenu();
    this.ui.call("Match resumed", `You and ${this.net.them.name}`);
  }

  _begin() {
    clearTimeout(this.slow);
    this.shown = "";
    const net = new Online(this.ui.game, {
      status: (s, name) => this.net === net && this._status(s, name),
      begun: () => this.net === net && this._begun(),
      trouble: (kind) => this.net === net && this._trouble(kind),
      asked: () => this._asked(),
    });
    this.net = net;
    this._say("Connecting…");
  }
  _begun() {
    clearTimeout(this.slow);
    if ($("lobby").hidden && $("menu").hidden) return;
    $("lobby").hidden = true;
    this.ui.leaveMenu();
    this.ui.refresh();
  }

  _status(s) {
    this.line = s;
    const { net } = this;
    clearTimeout(this.slow);
    if (!$("lobby").hidden) {
      const made = net.side === 0;
      this._say(
        s === "opening"
          ? "Connecting…"
          : s === "blocked"
            ? "The online service cannot be reached. Check your connection; this keeps trying."
            : made
              ? "Waiting for your friend. Keep the game open: it starts when they have joined."
              : "Looking for the match…"
      );
      if (!made && s === "alone") this.slow = setTimeout(() => this._say("Nobody has answered yet. Check the code, and that your friend has the game open."), 9000);
    }
    this.paint();
  }
  _trouble(kind) {
    const text = {
      full: "Two people are already playing with this code.",
      version: "One of you has an older version of the game. Close it on both phones, open it again, and try once more.",
      none: "Online play could not start on this device.",
    }[kind];
    if (kind === "gone") {
      const { game } = this.ui;
      if (!game.net) return;
      dropMatch();
      this.paint();
      const { name } = this.net.them;
      if (game.state === "over") {
        // The results stay up; there is just no next one.
        $("over-next").textContent = `${name} has left`;
        $("over-next").disabled = true;
        return;
      }
      this.ui.sheet(`${name} has left the match`, "It cannot go on without them.", [["Main menu", () => this.ui.toMenu()]]);
      return;
    }
    if ($("lobby").hidden) return this.ui.note(text);
    this._say(text);
    this.net.leave(true);
    this.net = null;
    $("lob-made").hidden = true;
    $("lob-go").disabled = readCode($("lob-in").value).length < CODE_LENGTH;
  }
  _asked() {
    const { ui } = this;
    ui.sheet(`${this.net.them.name} suggests a re-rack`, `The balls would be set up again, ${POOL ? "" : "with no points on the board and "}the same player to break.`, [
      ["Agree", () => ui.game.answer(true)],
      ["Play on", () => ui.game.answer(false)],
    ]);
  }

  /** What there is to know about the other phone, while playing. */
  paint() {
    const { game } = this.ui;
    const el = $("net");
    const on = !!game.net && game.state !== "over" && game.state !== "menu";
    el.hidden = !on;
    if (!on) return;
    const { name } = game.net.them;
    const { state, human } = game;
    const s = this.line;
    const cut = s === "opening" || s === "blocked";
    el.className = cut ? "bad" : s === "together" ? "good" : "away";
    el.lastElementChild.textContent = cut
      ? "Reconnecting…"
      : s !== "together"
        ? `${name} is away. The match waits.`
        : state === "think" && game.plan === "wait"
          ? `${name} is choosing a shot`
          : state === "await" && game.awaiting === "choice"
            ? `${name} is deciding`
            : human && state === "aim"
              ? "Your shot"
              : human
                ? `Playing ${name}`
                : `${name} is at the table`;
  }

  get _link() {
    const u = new URL(location.href);
    u.search = `?join=${this.code}`;
    u.hash = "";
    return u.href.replace(/index\.html/, "");
  }
  _share() {
    navigator.share({ title: "Baulk Line", text: `Play me at ${POOL ? "8-ball pool" : "snooker"}. The code is ${spaced(this.code)}.`, ...(WEB && { url: this._link }) }).catch(() => {});
  }
  _copy() {
    navigator.clipboard?.writeText(WEB ? this._link : this.code).then(
      () => this._say("Copied. Send it to your friend, and keep the game open."),
      () => this._say(`Tell your friend the code: ${spaced(this.code)}`)
    );
  }
}
