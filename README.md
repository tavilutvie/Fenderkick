# Fenderkick

Car football in the browser, for two players or for one against the bot. Push the ball into the other player's goal, use the glass walls to pass around their car, and be the first to reach the goal limit.

Built with [three.js](https://threejs.org) and [Physijs](https://github.com/chandlerprall/Physijs). It started as a final project for a computer graphics course.

## Play

There is nothing to install or build, but the game has to come from a web server.

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000>.

## Controls

| | Player 1 | Player 2 |
|---|---|---|
| Forward / back | `W` / `S` | `I` / `K` |
| Left / right | `A` / `D` | `J` / `L` |

`1`–`4` change the camera, `Esc` pauses, `M` mutes and `F` toggles full screen. The menus work with the mouse, with the arrow keys and `Enter`, or with a gamepad.

### Gamepad

Choose Gamepad for either player under New match, then press a button on it so that the browser notices it. If both players use one, the first gamepad belongs to player 1.

| | |
|---|---|
| Steer | Left stick or d-pad |
| Forward | Right trigger or `A` |
| Back | Left trigger, `B` or `X` |
| Next camera | `Y` |
| Pause | `Start` |

The names are those of an Xbox gamepad. A joystick without triggers can also drive with the stick alone.

### Bot

Choose Bot for player 2 to play alone, at an easy, normal or hard level. It drives its car with the same controls as a player, and power-ups work on it too.

## Cars

| Car | |
|---|---|
| Rover | Good at everything |
| Racer | Fastest, but easy to push around |
| Truck | Slow, but hard to stop |
| Buggy | Light and quick to turn |

Each player also picks one of six colours, which their goal, supporters and scoreboard take over. A match can have a time limit; a draw then goes to a golden goal.

## Power-ups

Bubbles appear on the pitch during play. Drive through one to use it at once.

| For your car | |
|---|---|
| Turbo | Drive much faster for 5 seconds |
| Giant car | Your car is big and heavy for 8 seconds |
| Power shot | Your next touch within 10 seconds blasts the ball, helped a little towards the goal |
| Magnet | Pulls the ball to your car for 5 seconds |
| Double goal | A goal within 15 seconds counts twice |

| Against the other car | |
|---|---|
| Freeze | Stops it for 2.5 seconds |
| Shrink | Makes it tiny for 8 seconds |
| Oil | It has little grip for 6 seconds |
| Crossed wires | Swaps its left and right for 5 seconds |
| Shockwave | Throws it and the ball away from you |

| Arena | |
|---|---|
| Goal shield | Closes your own goal for 8 seconds |
| Small goal | Makes your own goal much smaller for 12 seconds |
| Switch goals | Both players defend the opposite goal for 10 seconds |
| Giant ball | The ball grows for 10 seconds |
| Extra ball | A second ball that counts as well, for 15 seconds |
| Swap places | The two cars trade positions |
| Lights out | Only the headlights stay on for 7 seconds |

They can be switched off when setting up a match.

## Music

Choose a track in the settings, or Shuffle for another one in every match: Night Drive (synthwave), Terrace (stadium chant), Overtime (drum and bass), Carnival (samba), Arcade (chiptune) or Golden Hour (slow and warm). Music and sound effects have their own volume, and <kbd>M</kbd> mutes both.

The music follows the match. It is calm in the menus, plays with all instruments during a match, and gets faster and fuller when the next goal can decide it or in the last 30 seconds.

## Credits and shop

Every finished match earns credits: 20 for playing, 10 for each goal that a player scores and 30 for a win. Against the bot, a win is worth 20, 40 or 80 credits for the easy, normal and hard level. New players start with 100.

The shop sells looks only, so it gives nobody an advantage: colours, paint finishes, trails, goal shows and balls. Choose an item to see it on the pitch before you buy it. Both players share the credits and everything that was bought.

Credits and purchases are saved in the browser. They do not move to another browser or computer, and clearing the site data removes them.

## Code

| File | What it does |
|---|---|
| `main.js` | Sets up the scene and runs the frame loop |
| `match.js` | Rules and flow of a match, and the camera |
| `classes.js` | Physics of the cars, the ball and the arena |
| `arena.js` | Size of the pitch, walls, goals and floodlights |
| `powerups.js` | The power-up bubbles and what they do |
| `bot.js` | The computer opponent |
| `gamepad.js` | Gamepads and joysticks |
| `garage.js` | Car types and colour themes |
| `shop.js` | Credits, and what the shop sells |
| `graphics.js` | Models, stadium, lighting, reflections and post-processing |
| `ui.js`, `style.css` | Menus and in-game display |
| `sound.js` | Synthesised sound effects |
| `music.js` | The music: tracks as patterns of notes, and the synthesiser that plays them |
| `settings.js` | Preferences saved in the browser |

If the game is slow, choose Settings → Graphics → Low.

## Credits

Textures and sky are from [Poly Haven](https://polyhaven.com) (CC0); see [images/pbr/CREDITS.md](images/pbr/CREDITS.md).

[![Open in Visual Studio Code](https://classroom.github.com/assets/open-in-vscode-c66648af7eb3fe8bc4f294546bfd86ef473780cde1dea487d3c4ff354943c9ae.svg)](https://classroom.github.com/online_ide?assignment_repo_id=9228804&assignment_repo_type=AssignmentRepo)
