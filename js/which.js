/**
 * which.js: snooker or 8-ball. Every measurement in config.js follows from
 * this one choice, which is made once, before anything else is loaded. To
 * change games the page is loaded again.
 */
const KEY = "baulkline.game";
const NEXT = "baulkline.next";

const store = (s, k, v) => {
  try {
    if (v === undefined) return s().getItem(k);
    if (v === null) s().removeItem(k);
    else s().setItem(k, v);
  } catch {
    /* private browsing */
  }
  return null;
};
const local = () => localStorage;
const session = () => sessionStorage;

function choose() {
  if (globalThis.baulkGame) return globalThis.baulkGame; // tests
  if (typeof location === "undefined") return "snooker";
  // A friend's code says which game it is for: those for 8-ball begin with 8.
  const join = new URLSearchParams(location.search).get("join");
  if (join) return /^\W*8/.test(join) ? "pool" : "snooker";
  return store(local, KEY) === "pool" ? "pool" : "snooker";
}
export const GAME = choose();
export const POOL = GAME === "pool";
if (typeof document !== "undefined") {
  store(local, KEY, GAME);
  document.documentElement.dataset.game = GAME;
}

/**
 * The other game.
 * @param {object} then  what to do once it is there: { do: "join" | "rejoin", code }
 */
export function switchTo(game, then = null) {
  store(local, KEY, game);
  store(session, NEXT, then ? JSON.stringify(then) : null);
  location.replace(location.pathname);
}
/** What was to be done after changing games, once. */
export function arrived() {
  const s = store(session, NEXT);
  store(session, NEXT, null);
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}
