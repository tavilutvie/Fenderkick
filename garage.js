/*
 * The cars and colour themes that the players can choose from.
 *
 * body, cabin: sizes of the physics boxes [length, height, width]. The model with the
 *   same name in graphics.js is drawn to fit them. The front of a car is its -x side.
 * grip: friction of the tyres; more grip means tighter turns at speed.
 * drive: speeds are wheel speeds in radians per second (wheel radius is 2).
 *   turnCircle: measured radius of the tightest turn, for the bot.
 * rating: what the match setup shows, from 1 to 5.
 */
const CARS = {
  rover: {
    name: "Rover",
    text: "Good at everything",
    rating: { Speed: 3, Weight: 3, Turning: 3 },
    mass: 3000,
    body: [15, 4, 10],
    cabin: { size: [10, 8, 10], x: 0 },
    towBar: true,
    grip: 0.6,
    drive: { forwardSpeed: 34, reverseSpeed: 24, force: 24000, brakeForce: 6000, maxSteer: Math.PI / 4, steerSpeed: 3.5, steerForce: 400, turnCircle: 55 },
    icon: "M4 19v-5l3-2h9l3-6h19l3 6h12l5 3v5z M26 6l2-3h4l2 3z",
  },
  racer: {
    name: "Racer",
    text: "Fastest, but easy to push around",
    rating: { Speed: 5, Weight: 2, Turning: 2 },
    mass: 2200,
    body: [16, 3, 10],
    cabin: { size: [8, 2.4, 7], x: 1.4 },
    grip: 0.55,
    drive: { forwardSpeed: 41, reverseSpeed: 26, force: 26000, brakeForce: 6000, maxSteer: Math.PI / 5, steerSpeed: 3, steerForce: 400, turnCircle: 48 },
    icon: "M4 19v-5l2-5H3V7h9v2H9l1 3 9-1 6-4h9l9 5 14 4 3 3z",
  },
  truck: {
    name: "Truck",
    text: "Slow, but hard to stop",
    rating: { Speed: 2, Weight: 5, Turning: 2 },
    mass: 5200,
    body: [16, 5, 10],
    cabin: { size: [6.4, 5, 9], x: -1.6 },
    grip: 0.55,
    drive: { forwardSpeed: 29, reverseSpeed: 22, force: 38000, brakeForce: 9000, maxSteer: Math.PI / 4.6, steerSpeed: 3, steerForce: 600, turnCircle: 62 },
    icon: "M3 19V9h23V1h14l5 8h13l2 3v7z",
  },
  buggy: {
    name: "Buggy",
    text: "Light and quick to turn",
    rating: { Speed: 3, Weight: 1, Turning: 5 },
    mass: 1800,
    body: [12.5, 3.4, 9],
    cabin: { size: [7, 4.6, 7], x: 0.6 },
    grip: 0.9,
    drive: { forwardSpeed: 35, reverseSpeed: 28, force: 9000, brakeForce: 6000, maxSteer: Math.PI / 3.4, steerSpeed: 5.5, steerForce: 500, turnCircle: 21 },
    icon: "M8 19l-1-7h8l6-10h14l9 10 12 3 1 4z M19 12h20l-6-7H23z",
  },
};

/*
 * color: accents and the crowd. text: readable on dark. solid + ink: filled areas and
 * the text on them. trim: stripes and wheel rims. glow: light strips as [colour,
 * strength]; purer than color, because bright light washes out towards white.
 */
const PAINTS = {
  yellow: { name: "Yellow", color: "#f6b40c", text: "#f6b40c", solid: "#f6b40c", ink: "#0a0e18", trim: "#15161a", glow: [0xf6b40c, 5] },
  red: { name: "Red", color: "#e2411a", text: "#ff8463", solid: "#c5330f", ink: "#ffffff", trim: "#f2efe6", glow: [0xff0f06, 3.4] },
  blue: { name: "Blue", color: "#2b74ff", text: "#86b3ff", solid: "#1d5be0", ink: "#ffffff", trim: "#f2efe6", glow: [0x0630ff, 2.6] },
  green: { name: "Green", color: "#2fc552", text: "#62de80", solid: "#35bd55", ink: "#0a0e18", trim: "#15161a", glow: [0x06ff22, 2.2] },
  purple: { name: "Purple", color: "#8d4dff", text: "#bb9aff", solid: "#7338dd", ink: "#ffffff", trim: "#f0c04a", glow: [0x3414ff, 2.4] },
  pink: { name: "Pink", color: "#ff4f9d", text: "#ff8dbf", solid: "#fb5fa4", ink: "#0a0e18", trim: "#f2efe6", glow: [0xff0a38, 3.8] },
  // These are sold in the shop, see shop.js
  turquoise: { name: "Turquoise", price: 100, color: "#0fc7bd", text: "#5fe6dd", solid: "#14bdb3", ink: "#0a0e18", trim: "#15161a", glow: [0x04ffc8, 2.2] },
  orange: { name: "Orange", price: 100, color: "#ff7a14", text: "#ffa35c", solid: "#f57414", ink: "#0a0e18", trim: "#15161a", glow: [0xff4a02, 3.8] },
  white: { name: "White", price: 150, color: "#eef1f5", text: "#f4f6fa", solid: "#e8ebf0", ink: "#0a0e18", trim: "#1b2a4a", glow: [0xdfe9ff, 2.4] },
};

// Only player 2 can be the computer, and only if nobody is connected
const isBot = (player) => player === 1 && !Online.role && Settings.get("controls")[1] === "bot";

// What a player (0 or 1) looks like now: their own choice, or that of the one online
const playerLook = (player) => Online.look(player) || savedLook(player);

// The saved choice of a player; damaged or old settings fall back to the defaults
function savedLook(player) {
  const paintId = Shop.chosen("paint", player);
  const carId = CARS[Settings.get("cars")[player]] ? Settings.get("cars")[player] : "rover";
  const [finish, trail, party] = ["finish", "trail", "party"].map((kind) => Shop.chosen(kind, player));
  return { carId, car: CARS[carId], paintId, paint: PAINTS[paintId], finish, trail, party };
}
