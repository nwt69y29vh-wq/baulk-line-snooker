# Baulk Line Snooker

**Play it: https://nwt69y29vh-wq.github.io/baulk-line-snooker/**

Snooker and 8-ball pool in 3D, for phones and desktop browsers. Plain HTML, CSS and
JavaScript modules, with Three.js for drawing. There is no build step.

## Two games

The main menu has snooker, and a card that leads to 8-ball pool; from there
another leads back. Both share the physics, the players, the hall and the menus.
8-ball is played by the world rules on a nine-foot table: named pockets, ball in
hand, and a shot clock of 30 seconds (Settings, Play). `js/which.js` decides
which game it is when the page loads, and every measurement in `js/config.js`
follows from that, so changing games loads the page again.

## Run it

Browsers will not load JavaScript modules from a double-clicked file, so serve
the folder:

    python3 -m http.server 8000

Then open http://localhost:8000.

## Play it on a phone

With GitHub Pages: Settings, Pages, "Deploy from a branch", branch `main`,
folder `/ (root)`, Save. The address appears at the top of that page a few
minutes later. Any other host with HTTPS works too: upload the whole folder.

Open the address on the phone and choose "Add to Home Screen". Open the game
from its new icon once while online and wait for the menu. After that it also
works offline.

## Play a friend online

Main menu, Online. One of you creates a match and sends the six-character code
(or the link that goes with it); the other joins with it. Nothing to install
and no account. Codes for 8-ball begin with an 8, so the other phone goes over to
that table by itself.

There is no server of our own behind this: a page on GitHub Pages cannot have
one. The two phones pass each other small sealed notes through free public MQTT
relays (the list is at the top of `js/net/link.js`), several at once in case one
is down. That is fine for friends. Those relays promise nothing, though, so for
a real launch put the address of a relay of your own in that list; any MQTT
broker with secure WebSockets will do.

Whoever plays a stroke is right about it. Their phone sends the stroke, and
then how it ended; the other phone plays the same stroke with the same physics
and corrects itself should it differ. Raise `PROTOCOL` in `js/net/online.js`
when a change to the physics or the rules means that old and new copies of the
game should not play each other.

## One file, no server

    npm install esbuild
    node tools/offline/build.mjs offline

This writes `offline/Baulk Line Snooker.html`, the whole game in one file that
opens straight from disk. (Online play needs the web version.)

`docs/How the game works.pdf` explains the code in plain English.

## Test it

Needs Node 18 or later, nothing to install.

    npm test                             physics, key shots, both sets of rules
    node tests/match.js pro 3 1          whole frames, computer v computer
                                         (level, frames, seed)
    node tests/match8.js pro 3 1         the same at 8-ball

`match.js` checks after every stroke that the balls, the scores and the rules
still agree with each other.

## Where things are

    js/which.js             snooker or 8-ball
    js/config.js            every dimension and physical constant
    js/physics/engine.js    ball motion, collisions, cushions, pockets
    js/physics/geometry.js  cushion and pocket shapes
    js/physics/cue.js       what the cue can reach, and forced elevation
    js/physics/rack.js      racking, re-spotting, touching balls
    js/rules.js             rules of the frame; knows nothing about graphics
    js/rules8.js            the same for 8-ball
    js/ai.js                the computer player
    js/ai8.js               what it does differently at 8-ball
    js/pool.js              ball in hand, called pockets, practice tables
    js/replay.js            the instant replay
    js/predict.js           the aiming guide, run on the same physics
    js/game.js              turns, modes, saved matches
    js/stroke.js            the timing of a cue action
    js/cast.js              the players you can be, or meet
    js/lobby.js             making and joining an online match
    js/net/online.js        one match on two phones: turns, strokes, coming back
    js/net/link.js          the line between them: sealed, numbered, sent again
    js/net/mqtt.js          a small client for the relays
    js/ui.js, js/input.js   controls and scoreboard
    js/ui8.js               shot clocks, balls left, naming a pocket
    js/options.js           the settings pages, with their previews
    js/audio.js             the mixer: five faders, and what the hall is doing
    js/acoustics.js         knocks at the table, worked out from the contact
    js/sounds-data.js       the audience, as recorded (made by tools/sound)
    js/wear.js              chalk and polish that play leaves on the cloth
    js/render/scene.js      puts the picture together, draws only when needed
    js/render/table.js      cloth, wood, cushions, pockets, legs
    js/render/table8.js     the pool table
    js/render/arms.js       the player's arms, sleeves and hands
    js/render/hands.js      the hand skeleton, and sleeves that bend
    js/render/hands-data.js the hand model and its joint angles (made by tools/)
    js/render/player.js     whoever is at the table, as the television sees them
    js/render/company.js    the referee, and the player who sits and waits
    js/render/stance.js     where feet, hips, arms and eyes go for any shot
    js/render/walk.js       the way round the table, footprint by footprint
    js/render/hair.js       short hair: the cut, the comb and the strands
    js/render/locks.js      long wavy hair, lock by lock
    js/render/lie.js        the table as something solid, for hands, cues and sleeves
    js/render/rest.js       the rests: cross, spider and swan-neck, and which to use
    js/render/marks.js      the sheet that the marks on the cloth are drawn on
    js/render/player-data.js  the player's body and clothes (made by tools/)
    js/render/balls.js      balls with traced reflections and soft shadows
    js/render/lighting.js   the lamps, shared by everything they light
    js/render/textures.js   cloth, wood, leather and cue patterns, all drawn
    js/render/venue.js      the plan of the hall and its light
    js/render/boards.js     what the LED boards and big screens show
    js/render/arena.js      stands, balcony, boards, screens, lighting rig
    js/render/crowd.js      the audience, drawn in one call
    js/render/camera.js     the player's views and the television cameras
    js/render/guides.js     the lines that show where balls will go
    js/render/effects.js    chalk dust
    sw.js                   offline cache
    img/                    the audience (made by tools/crowd), the skin of the
                            faces (tools/player/face.py) and the photographs on
                            the menu (tools/pictures)
    tools/pose-hands.mjs    poses the hand model; only needed to change a pose
    tools/crowd/            sculpts, lights and draws the spectators; only needed
                            to change them (python3 tools/crowd/sheet.py)
    tools/player/build.py   makes the player; only needed to change the body or
                            clothes. Needs numpy and the data folder of
                            MakeHuman (github.com/makehumancommunity/makehuman):
                            python3 -I tools/player/build.py <makehuman/data>
    tools/player/face.py    winds MakeHuman's photographed skins round the head
    tools/pictures/         take.mjs photographs the tables for the menu with a
                            simulated lens, hall.py paints the backdrop, icons.mjs
                            makes the Home Screen icons
    tools/sound/build.py    makes the applause, coughs and voices; only needed to
                            change them. Needs numpy, scipy, ffmpeg and the audio
                            folder of ESC-50 (github.com/karolpiczak/ESC-50)

If you add or rename a file, add it to the list in `sw.js` too.

## Aiming guide

The white line runs from the cue ball to the first ball it will touch, where a
faint ball shows the contact. From there the object ball's own line runs on
until it reaches a pocket, a cushion or another ball, so you can see at a
glance whether the pot is on. Where the ball would run out of pace, the rest of
the line is dashed. The white has its own line from the contact as well, up to
1.7 m long, bending with any screw or follow and stopping at its next cushion or
ball. The lines are as wide as a ball where they start and fade with distance.
Nothing is shown after that: no rebounds, no second contacts. If a cushion comes
first, the white line stops at the cushion. Settings, Aiming can show
less of this or none, and change the thickness, fade and brightness.

The lines come from the same physics as the shot itself, so they allow for
throw, squirt and swerve.

## Arms and hands

In the view behind the cue you see your own arms. The hands are a real skeleton
of 25 joints each, bent on the graphics chip, so they move without any stored
animation. One timing curve (`js/stroke.js`) drives the cue and both hands
together: backswing, a short pause, a delivery that reaches the ball at exactly
the speed it is struck with, and a follow-through.

The bridge hand looks for a free place on the cloth or the rail, arches higher
when the cue has to come over a ball, and stays planted while the cue slides
through it. If you aim somewhere it cannot stay, it lifts, moves and settles
again. The back arm swings from the elbow, the wrist gives and the fingers
loosen as the cue goes back. Each turn starts standing up with both hands in
view; touching the screen gets you down on the shot faster. Once you are down,
the back hand is behind your eyes, as it is for a real player, so only the
bridge hand shows. Skin, shirt, left or right hand, and turning the arms off
are under Settings, Player.

## The player at the table

The television cameras show somebody at the table: the computer's player, or you
after your own shot. The stance is worked out for every shot, not played back:
feet on the floor, hips to the side of the line, bridge hand near the white,
chin on the cue, and an upright forearm at the strike. The cue and the hand
round it are kept outside the outline of the body. When the white is out of
reach they use a rest, and swap hands if that saves crossing the arms. The rests
are always the size they really are: the cross, lying flat or on its side; the
spider, to cue over a ball; the swan-neck, when there is no room to stand a
spider. For the longest shots there is a longer stick, and an extension on the
cue. In your own view the same rest takes the place of the bridge hand.

Between shots the computer's player chalks the cue, walks round the table with
feet that stay where they are put, steps into the shot and gets down. The main
camera shows the start of the walk and a close-up the end of it; touch the
screen to skip ahead. Each opponent has a face and a build of their own. In the
main camera, a player who would stand between the camera and the table is left
out while the balls run. Your player has the skin, hair, clothes and hand you
chose.

## How the computer decides

Club looks for pots and tries a few safeties. League and Pro weigh every shot in
points: what a pot brings and leads to, what the other player finds if it
misses, and what a safety leaves or a snooker may bring. They play the best
safeties out again with small errors, and choose one that still works. The
levels differ in cueing accuracy as well; nobody gets help from the physics.

## Cameras

You aim from behind the cue. A moment after the strike the picture dissolves to
the main television camera, high behind the black end, which holds the whole
table still until the balls stop; then you are back at the table. Touch the
screen to get there sooner. When the computer plays, a lower camera shows the
player getting down and lining up, then the main camera takes the shot. Settings, Camera lets you watch
from overhead or from behind the cue instead.

## The hall and the crowd

The hall is built from a plan in `venue.js`, and one light model lights all of
it: the glow from the table, the pools from the lamps, the colour washed over
the stands. That light is worked out once at start-up and stored in the shapes,
so the whole hall costs about a dozen draw calls.

The audience is 24 people, sculpted and lit offline by a small program
(`tools/crowd`), each in five poses: sitting, turned, hands apart, hands
together, and aghast. The game picks a person, a pose, a colour of clothes and
the light for every seat. They clap a good pot, put their hands to their heads
at a near miss or a foul, and some stand for a big break while a wave of light
runs round the boards. The crowd setting, battery quality and the phone's
reduced motion setting keep them still.

## Sound

A snooker ball does not ring: its lowest note is near 18 kHz. What you hear when
two balls meet is the air pushed by two small spheres that change speed in a
third of a millisecond. `acoustics.js` works that pulse out from the length of
the contact (Hertz) and the way a sphere radiates (Koss and Alfredson, 1973), so
a soft touch sounds duller than a hard one. The tip is softer and stays on the
ball three times as long; there you hear the shaft. The hall is nearly silent
while somebody is at the table, applause waits until the balls have all but
stopped, and it dies away when the next player gets down.

## Cloth and chalk

The baize is drawn from single wool fibres, brushed up the table. Marks build up
as a match goes on. The tip leaves chalk on the white; the game follows that spot
as the ball turns, and it prints on the cloth each time it comes round, once
every 16.5 cm, fainter each time. Dust falls where the tip strikes, and a ball
that skids polishes a line in the nap. Marks are saved with a match, brushed off
for a new one, and never change the roll of a ball.

## Physics

Units are metres, kilograms and seconds. Nothing is scripted: shots are worked
out from impulses, friction and gravity.

- **Cloth.** A struck ball slides, friction turns the slide into roll, then it
  rolls to rest. Follow, stun, screw and swerve come out of that.
- **Air.** A little resistance, worked out from the size and weight of a ball.
  It is nothing at rolling pace and matters only on hard shots.
- **Ball to ball.** Restitution plus friction that depends on surface speed
  (Marlow's measurements, fitted by Alciatore), which gives throw.
- **Cushions.** The impulse model of Mathavan, Jackson and Parkin (2010). Side,
  top and pace all change the rebound.
- **Pockets.** Curved jaws and holes in the slate. Balls rattle, hang and drop.
- **Cue.** Tip offset, squirt and elevation. Tight on a cushion, or bridging
  over a ball, the butt has to come up, as on a real table.

Collisions are solved at their moment of impact, so a shot plays out the same
at any frame rate.

The power bar runs from a tap of 0.2 m/s to a full-blooded 5.2 m/s at the cue
tip. For comparison, motion capture of one elite player (Kong and others, 2021)
measured 2.6 m/s for a top spin stroke and 4.0 m/s for deep screw. A low strike
turns part of the blow into spin, so the cue ball leaves more slowly; players
hit screw shots harder to make up for it, and the power bar does the same (up to
7 m/s for the deepest screw at full power, `CUE.drive`). The white still never
leaves faster than from a centre strike. With the balls a metre apart and full
screw, the white travels about 1.3 m after the contact at 60% power, 3.9 m at
80% and 6.2 m at 100%; the cloth rubs the spin off on longer or softer shots.

With a centre strike, half power sends the white about two lengths of the table,
full power about four. A rolling ball leaves a cushion at about 0.91 of its
speed and settles to 0.58 once it is rolling again.

A few values vary between real tables and were chosen within a realistic range:
the exact pocket template, rolling resistance (the "Table speed" setting), cue
weight and top cue speed. They are all in `js/config.js`.

## Rules

Covered: red and colour sequence, the colours in order, penalties of 4 to 7,
free ball, foul and a miss with balls replaced, the three-miss warning,
touching ball, playing again after a foul, re-spotting when spots are covered,
balls forced off the table, in hand from the D, re-spotted black, stalemate
re-racks, conceding, and best of 1, 3, 5 or 9.

A miss is a referee's judgement in real snooker. Here one is called whenever
the cue ball fails to hit a ball on first, unless either player needs snookers.

## Licences

Three.js is MIT (`vendor/three.LICENSE`). The hands are posed from the WebXR
Input Profiles generic hand, MIT (`js/render/hands.LICENSE.txt`). The player's
body comes from MakeHuman, CC0 (`js/render/player.LICENSE.txt`). Clapping,
coughs and footsteps are recordings released as CC0 on freesound.org; the people
who made them are named at the top of `js/sounds-data.js`. Barlow
and Open Sans are under the SIL Open Font License (`fonts/OFL.txt`, `fonts/OFL-OpenSans.txt`).
