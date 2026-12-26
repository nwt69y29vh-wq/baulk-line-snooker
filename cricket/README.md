# Middle Stump Cricket

A cricket batting game for phones, held upright, seen as on television: a fixed
camera, front on to the batter. One swipe plays the shot: its direction, length
and timing are read, the batter picks the stroke that suits the ball, and real
ball physics decide what happens next. Then the other cameras take over.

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
`cameras.test.mjs` plays 420 balls and measures every camera shot: the same frame
for every delivery, the ball always in the picture, nothing that jerks.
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
    js/game/strokes.js      the strokes that have been drawn, and where each meets
                            the ball
    js/game/umpire.js       one passage of play from all of the above
    js/game/match.js        innings, targets, results, the world tour
    js/game/teams.js        the countries
    js/game/words.js        a line for every ball
    js/render/sprites.js    draws the players from their sheets, in any kit and
                            any light
    js/render/sprites-data.js  where each picture is (made by tools/sprites)
    js/render/cast.js       which picture of everybody belongs at a given moment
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
    tools/offline-list.py   writes the list of files into sw.js
    tools/figures/build.py  makes the body and the kit that are drawn
    tools/sprites/          moves them, dresses them, and draws the sheets

## Physics

Metres, kilograms, seconds. Nothing is scripted.

- **Size.** The ball is 7.2 cm across, everywhere and always. It is drawn at that
  size against the bat, the stumps and the men, from every camera; only where
  that would be under a dot on the glass is it kept to a dot. What helps the eye
  is what helps it on television: the smear of the shutter, and a drawn line for
  the flight of a ball in the air.
- **Air.** Drag that eases as a fast ball's wake turns turbulent, the Magnus
  force from spin, and a side force from a held seam that works best near
  70 mph. Humid and cloudy air strengthens it; wind acts on all of it. A new ball
  swings most, reverse swing needs pace, and a spinner's ball drifts against the
  turn before it bites.
- **Pitch.** An impulse with friction and a little spring sideways. On soft ground
  the ball digs a dent and has to climb out of it. A ball let go at 143 km/h
  reaches a hard pitch at 135 and leaves it at 120; a good length reaches the top
  of the stumps; an off-break turns three to seven degrees when dry.
- **Grass.** It hops, then skids, then rolls, once friction has given it the spin
  for that. Past the rope it runs on to the boards.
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
absorb, and how fast the clock runs while the ball is on its way: 72%, 85% or
real time. It never changes the physics.

## The players

Every player is a sequence of pictures, nearly 2,000 in all, drawn beforehand with
Blender's path tracer: skin, cloth, leather and willow under one sun and an open
sky.

- **Movement.** Batting is built from its mechanics (`tools/sprites/moves.mjs`):
  the weight loads on the back foot, the stride lands before the hands come
  down, hips turn ahead of shoulders and shoulders ahead of the bat, and the
  finish settles over a braced front leg. Feet that are down do not slide.
  Running, walking and throwing are recordings of people, from the CMU motion
  capture library. Shirts and trousers are simulated as cloth on top.
- **Every moment in between.** With each picture comes a small map of how each
  point of it moves to the next. The game bends both pictures along that way until
  they meet, and swings the bat along its true arc, so movement is continuous at
  any frame rate and in slow motion, with no fading from one to the other.
- **Colour and light.** A picture stores light, not colour: sun in red, sky in
  blue. A second sheet says what each point is made of. The game puts them
  together with a team's colours and the light of the hour, so one set of
  drawings does for sixteen countries, two kits, every skin, and day, evening
  and night. Shadows are the figure's own outline laid along the ground.
- **What you see is what is hit.** The simulation meets the ball where the
  drawn stroke does, or as near as the ball allows, and the pads it can strike
  are the ones in the picture. The common strokes are drawn for a low, a middling
  and a high ball. The batter moves across while his feet are off the ground, and
  leans, stretches or crouches for the rest; what that cannot make up, he misses
  or mishits.
- **Memory.** Only the strokes that this ball could call for are kept ready.
  The bowler walks back while they are fetched.

To change them (Node, and Python with bpy, numpy, scipy, pillow, OpenEXR):

    python3 -I tools/figures/build.py <makehuman/data>
    node tools/sprites/sequences.mjs <cmu-mocap/data> jobs
    for j in jobs/*_*.json; do python tools/sprites/draw.py $j drawn; done
    python tools/sprites/pack.py drawn jobs
    python tools/offline-list.py

`tools/sprites/look.py` shows drawn frames in a kit. All of it takes about
two hours on four cores.

## Television

During the delivery there is one camera, high behind the bowler's arm on a long
lens, with the whole pitch in the picture. It is the same to the centimetre for
every ball, and it does not move until the ball is hit. Then it goes with the
ball. Ordinary balls are left to it. For a boundary or a catch one other angle
finishes the story (on the rope, above, behind the ball, on the man underneath),
then a signal or a face, then the stroke again from square of the wicket, slowly.

The whole passage of play is worked out at the moment of contact and everything
on the field is a function of time, so every shot can be rehearsed: its path is
worked out from end to end, smoothed both ways, and widened wherever the ball
would have slipped out of it.

## Licences

Three.js is MIT (`vendor/three.LICENSE`). The body of the figures comes from
MakeHuman, CC0 (`img/figures.LICENSE.txt`). Some movement comes from the CMU
Graphics Lab Motion Capture Database (mocap.cs.cmu.edu), free for all uses; it was
created with funding from NSF EIA-0196217. The spectators in
`img/crowd.webp` were drawn from the same figures. Flags are from flag-icons, MIT
(`img/flags/LICENSE.txt`); the West Indies picture was drawn for this game. Applause
was recorded by people who released it as CC0, named in
`js/audio/claps-data.js`. Archivo is under the SIL Open Font License
(`fonts/OFL-Archivo.txt`).
