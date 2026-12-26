# Middle Stump Cricket

A 3D cricket batting game for phones, held upright. One swipe plays the shot:
its direction, length and timing are read, the batter picks the stroke that
suits the ball, and real ball physics decide what happens next. Then the
television cameras take over.

Plain HTML, CSS and JavaScript modules, with Three.js for drawing. There is no
build step, and the folder does not depend on anything outside itself.

## Run it

Browsers will not load JavaScript modules from a double-clicked file, so serve
the folder:

    python3 -m http.server 8000

Then open http://localhost:8000. To put it on a phone, host the folder anywhere
with HTTPS (GitHub Pages will do), open the address and choose "Add to Home
Screen". After the first visit it works offline.

## Test it

Needs Node 18 or later, nothing to install.

    npm test

`physics.test.mjs` compares the ball and bat with numbers measured in real
cricket. `rules.test.mjs` covers scoring, results, umpiring, shot selection, and
bowls and hits a ball in every mix of pitch, weather and outfield.
`files.test.mjs` checks the offline list and that every menu option exists in
the game.

## Where things are

    js/config.js            dimensions, pitches, weather, outfields, difficulty
    js/main.js              the clock of the ball in play; joins everything up
    js/core/vec.js          vectors, rotations, seeded random numbers
    js/core/store.js        settings, records and tour, kept on the phone
    js/physics/ball.js      flight, swing, spin, bounce, roll
    js/physics/bat.js       the bat as a solid thing, and the collision
    js/game/bowling.js      what is bowled, and the release that lands it there
    js/game/shots.js        the twenty shots, and the choice between them
    js/game/batting.js      from swipe to swing; lbw, bowled, pads
    js/game/fielding.js     fields, catches, stops, throws, running
    js/game/umpire.js       one passage of play from all of the above
    js/game/match.js        innings, targets, results, the world tour
    js/game/teams.js        the countries
    js/game/words.js        a line for every ball
    js/render/rig.js        poses to bones, by inverse kinematics
    js/render/stances.js    how cricketers move
    js/render/people.js     the figures and their cloth
    js/render/people-data.js  body and kit (made by tools/people)
    js/render/cast.js       everybody on the field at a given moment
    js/render/field.js      grass, strip, creases, stumps, rope, boards
    js/render/venue.js      stands, crowd, trees, hills, floodlights, screens
    js/render/sky.js        sun, sky, clouds, rain, shadows
    js/render/textures.js   everything printed, mown or stitched, drawn in code
    js/render/director.js   the television cameras and the edit
    js/render/stage.js      the renderer; picture quality
    js/audio/sound.js       bat, ball, crowd and each country's musicians
    js/ui/options.js        every choice in the menus, in one list
    js/ui/ui.js, input.js   menus, scoreboard, swipes
    sw.js                   offline cache; list new files here
    tools/people/build.py   makes the figures. Needs numpy, fast-simplification
                            and the data folder of MakeHuman:
                            python3 -I tools/people/build.py <makehuman/data>
    tools/people/*.html     a turntable, and one ball at one ground, for looking at
    tools/crowd/build.mjs   draws the spectators (needs Playwright)

## Physics

Metres, kilograms, seconds. Nothing is scripted.

- **Air.** Drag that eases as a fast ball's wake turns turbulent, the Magnus
  force from spin, and a side force from a held seam that works best near
  70 mph. Humid and cloudy air strengthens it; wind acts on all of it.
- **Pitch.** An impulse with friction. Hardness, grip, give, seam movement and
  unevenness come from the pitch chosen. A quick bowler's good length reaches
  the top of the stumps; an off-break turns three to seven degrees when dry.
- **Bat.** A solid blade of 1.2 kg swings on an arc. Where the ball meets it sets
  how much of the bat it feels and how lively the wood is, so the middle, toe,
  splice and edges all differ. A clean hit carries 70 to 100 m.
- **Timing.** The batter is told where the ball will be when you swipe and
  places the bat there. A small error is made up for by hurrying or holding the
  swing, which costs power. A large one means the face has turned, or the bat
  has gone. Swipe before a turning ball pitches, and the bat goes where it was
  meant to be.
- **Field.** Every fielder runs from where the map shows him. Catches depend on
  how far, how fast and how long he had.

Difficulty changes the bowling, the fielding, how much timing error a batter can
absorb, and how fast the clock runs while the ball is on its way: 60%, 75% or
real time. It never changes the physics.

## Television

The whole passage of play is worked out at the moment of contact and everything
on the field is a function of time, so the director knows what is coming, and
slow motion and replays cost nothing.

## Licences

Three.js is MIT (`vendor/three.LICENSE`). The body of the figures comes from
MakeHuman, CC0 (`js/render/people.LICENSE.txt`). Flags are from flag-icons, MIT
(`img/flags/LICENSE.txt`); the West Indies picture was drawn for this game. Applause
was recorded by people who released it as CC0, named in
`js/audio/claps-data.js`. Archivo is under the SIL Open Font License
(`fonts/OFL-Archivo.txt`).
