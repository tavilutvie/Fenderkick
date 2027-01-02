/*
 * Gamepads and joysticks, through the browser's Gamepad API. Browsers only show a
 * gamepad to the page after one of its buttons has been pressed.
 *
 * Who plays with a gamepad is chosen in the match setup. If both players do, the
 * gamepad that was connected first belongs to player 1. Online, every gamepad
 * steers the car of whoever sits at this computer.
 */
const Gamepads = (function () {
  // Button numbers of the standard layout (Xbox names)
  const A = 0, B = 1, X = 2, Y = 3, LEFT_TRIGGER = 6, RIGHT_TRIGGER = 7, START = 9;
  const UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;

  const connected = () => [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter((pad) => pad && pad.connected);
  const value = (pad, button) => (pad.buttons[button] ? pad.buttons[button].value : 0);
  const pressed = (pad, button) => value(pad, button) > 0.5;
  // Sticks never rest exactly at 0
  function axis(pad, number, deadZone) {
    const position = pad.axes[number] || 0, size = Math.abs(position);
    return size < deadZone ? 0 : Math.sign(position) * Math.min(1, (size - deadZone) / (0.95 - deadZone));
  }

  // The gamepad of a player, or undefined
  function of(player) {
    if (Online.role) return player === Online.me ? connected()[0] : undefined;
    if (Settings.get("controls")[player] !== "gamepad") return undefined;
    return connected()[player === 1 && Settings.get("controls")[0] === "gamepad" ? 1 : 0];
  }

  // What the player does with the car: drive and steer from -1 to 1 (1 = forward, left)
  function read(player) {
    const pad = of(player);
    if (!pad) return { drive: 0, steer: 0 };
    const forward = Math.max(value(pad, RIGHT_TRIGGER), pressed(pad, A) || pressed(pad, UP) ? 1 : 0);
    const back = Math.max(value(pad, LEFT_TRIGGER), pressed(pad, X) || pressed(pad, B) || pressed(pad, DOWN) ? 1 : 0);
    let drive = Math.abs(forward - back) < 0.08 ? 0 : forward - back;
    // The stick alone is enough too, for joysticks without triggers
    if (!forward && !back) drive = -axis(pad, 1, 0.4);
    const cross = (pressed(pad, LEFT) ? 1 : 0) - (pressed(pad, RIGHT) ? 1 : 0);
    return { drive, steer: cross || -axis(pad, 0, 0.15) };
  }

  // Menu actions: one for each press, and repeated while a direction is held
  const held = {}; // pad and action -> time of the next repeat
  function actions(now) {
    const list = [];
    connected().forEach((pad) => {
      const states = {
        up: pressed(pad, UP) || (pad.axes[1] || 0) < -0.6,
        down: pressed(pad, DOWN) || (pad.axes[1] || 0) > 0.6,
        left: pressed(pad, LEFT) || (pad.axes[0] || 0) < -0.6,
        right: pressed(pad, RIGHT) || (pad.axes[0] || 0) > 0.6,
        select: pressed(pad, A),
        back: pressed(pad, B),
        camera: pressed(pad, Y),
        pause: pressed(pad, START),
      };
      Object.keys(states).forEach((action) => {
        const key = pad.index + action;
        if (!states[action]) return delete held[key];
        const direction = ["up", "down", "left", "right"].includes(action);
        if (!(key in held)) held[key] = now + 420;
        else if (direction && now > held[key]) held[key] = now + 130;
        else return;
        list.push(action);
      });
    });
    return list;
  }

  return {
    read,
    actions,
    isConnected: (player) => Boolean(of(player)),
    count: () => connected().length,
  };
})();
