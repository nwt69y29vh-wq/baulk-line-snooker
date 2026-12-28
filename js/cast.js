/**
 * cast.js: the players you can be, or meet. `build` and `hair` name a body and
 * a head of hair in player-data.js and locks.js.
 */
export const CAST = {
  reid: { name: "Reid", build: "reid", hair: "reid", skin: "tan", shirt: "white", vest: "black" },
  jet: { name: "Jet", build: "jet", hair: "jet", skin: "tan", shirt: "black", vest: "coal" },
  cass: { name: "Cass", build: "cass", hair: "cass", skin: "tan", shirt: "white", vest: "black" },
};

/** The players of the house, one for each level of the computer. */
const HOUSE = {
  club: { skin: "tan", hair: "grey", vest: "green", shirt: "white", build: "club" },
  league: { skin: "fair", hair: "fair", vest: "burgundy", shirt: "white", build: "league" },
  pro: { skin: "brown", hair: "dark", vest: "grey", shirt: "white", build: "pro" },
};

/** Somebody else, when both want to be the same. */
export const other = (key, taken) => (key !== taken || !CAST[key] ? key : Object.keys(CAST).find((k) => k !== taken));

/** What you wear: one of the cast, or as you have dressed yourself. */
export function dress(s) {
  const c = CAST[s.who];
  if (c) return { skin: c.skin, shirt: c.shirt, vest: c.vest, hair: c.hair, build: c.build, hand: s.hand };
  const hair = s.hair === "auto" ? (s.skin === "fair" ? "brown" : "dark") : s.hair;
  return { skin: s.skin, shirt: s.shirt, vest: s.vest, hair, build: "you", hand: s.hand };
}

/** And what somebody else does. */
export function dressed(key, level) {
  const { name, ...c } = CAST[key] ?? HOUSE[level] ?? HOUSE.league;
  return { ...c, hand: "right" };
}
