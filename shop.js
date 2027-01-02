/*
 * Credits and the shop. Players earn credits with finished matches and spend them on
 * looks only, so nobody can buy an advantage. Credits and purchases are saved in the
 * browser and shared by both players, who usually play on the same computer.
 *
 * Every kind of goods has items as { name, price, text, look }. No price: free for
 * everybody. look: the CSS background of its picture in the shop, where var(--team) is
 * the colour of the player. The effects themselves are in graphics.js.
 */
const FINISHES = {
  gloss: { name: "Gloss", text: "Fresh from the showroom.", look: "linear-gradient(160deg, #fff9 8%, transparent 34%), var(--team)" },
  matte: { name: "Matte", price: 100, text: "Flat paint without any shine.", look: "var(--team)" },
  metallic: { name: "Metallic", price: 200, text: "Coarse metal flakes that catch the floodlights.", look: "repeating-linear-gradient(115deg, #fff3 0 2px, transparent 2px 6px), linear-gradient(160deg, #fff8, transparent 45%, #0007), var(--team)" },
  chrome: { name: "Chrome", price: 400, text: "A coloured mirror on wheels.", look: "linear-gradient(175deg, #fffc 0 22%, #fff3 45%, #000a 52%, #fff5 78%), var(--team)" },
};
const TRAILS = {
  none: { name: "None", text: "Nothing but tyre marks.", look: "none" },
  neon: { name: "Neon", price: 150, text: "A streak of light in the colour of your car.", look: "linear-gradient(90deg, transparent, var(--team) 80%, #fff)" },
  fire: { name: "Fire", price: 250, text: "Leaves the grass burning, or so it seems.", look: "linear-gradient(90deg, transparent, #b51800 35%, #ff7a00 70%, #ffe680)" },
  rainbow: { name: "Rainbow", price: 350, text: "All the colours at once.", look: "linear-gradient(90deg, transparent, #8d4dff 20%, #2b74ff 38%, #2fc552 56%, #f6e00c 74%, #ff4020)" },
};
const PARTIES = {
  crowd: { name: "Crowd", text: "The supporters jump and take pictures.", look: "radial-gradient(circle, #cfe2ff 0 1px, transparent 2px) 0 0 / 11px 9px" },
  confetti: { name: "Confetti", price: 150, text: "Two cannons beside the goal fire paper in your colour.", look: "conic-gradient(var(--team) 25%, transparent 0 50%, #fdf3df 0 75%, transparent 0) 0 0 / 14px 14px" },
  sparks: { name: "Sparks", price: 250, text: "A golden fountain along the goal line.", look: "repeating-linear-gradient(90deg, #ffcf5a 0 2px, transparent 2px 9px), linear-gradient(0deg, #ff9a1f, transparent)" },
  fireworks: { name: "Fireworks", price: 400, text: "Rockets burst above the goal you scored in.", look: "radial-gradient(circle at 30% 45%, #fff 0 5%, var(--team) 9%, transparent 34%), radial-gradient(circle at 72% 40%, #fff 0 4%, #ffd23c 8%, transparent 30%)" },
};
const BALLS = {
  classic: { name: "Classic", text: "White, with black pentagons.", look: "radial-gradient(circle at 50% 45%, #15171c 0 22%, #f1f1ee 24%)" },
  beach: { name: "Beach", price: 100, text: "Holiday colours. It weighs the same as the others.", look: "conic-gradient(#e2411a 60deg, #f1f1ee 0 120deg, #1d6fe0 0 180deg, #f1f1ee 0 240deg, #f6b40c 0 300deg, #f1f1ee 0)" },
  neon: { name: "Neon", price: 200, text: "Glowing seams that are easy to follow in the dark.", look: "radial-gradient(circle, #10141f 0 38%, #2af0ff 41% 47%, #10141f 51%)" },
  lava: { name: "Lava", price: 300, text: "Cooled down on the outside only.", look: "radial-gradient(circle, #1a0d0a 0 38%, #ff5a14 41% 47%, #1a0d0a 51%)" },
  gold: { name: "Gold", price: 500, text: "For the winners of everything else.", look: "radial-gradient(circle at 35% 28%, #fff6d0, #f0b62a 40%, #7a4d05)" },
};

// saved: name in Settings. each: both players choose their own.
const GOODS = {
  paint: { name: "Colours", items: PAINTS, saved: "paints", each: true },
  finish: { name: "Finishes", items: FINISHES, saved: "finishes", each: true },
  trail: { name: "Trails", items: TRAILS, saved: "trails", each: true },
  party: { name: "Goal shows", items: PARTIES, saved: "parties", each: true },
  ball: { name: "Balls", items: BALLS, saved: "ball", each: false },
};

const Shop = (function () {
  const REWARD = { match: 20, goal: 10, win: 30, beatBot: { easy: 20, normal: 40, hard: 80 } };
  let tried = null; // { kind, player, id } that is shown on the pitch, but not chosen

  const credits = () => Math.max(0, Math.floor(Number(Settings.get("credits"))) || 0);
  const owned = () => (Array.isArray(Settings.get("owned")) ? Settings.get("owned") : []);
  const owns = (kind, id) => !GOODS[kind].items[id].price || owned().includes(kind + "-" + id);

  // What both players use now, as [player 1, player 2]. Damaged settings, or items
  // that were never bought, fall back to the free ones.
  function saved(kind) {
    const { items, saved: name, each } = GOODS[kind];
    const free = kind === "paint" ? ["yellow", "red"] : Array(2).fill(Object.keys(items)[0]);
    const value = Settings.get(name), ids = each ? [0, 1].map((i) => value && value[i]) : [value, value];
    const valid = ids.map((id) => typeof id === "string" && items.hasOwnProperty(id) && owns(kind, id));
    // Two cars of the same colour could not be told apart
    if (kind === "paint" && (!valid[0] || !valid[1] || ids[0] === ids[1])) return free;
    return ids.map((id, i) => (valid[i] ? id : free[i]));
  }
  function replace(kind, player, id) {
    const ids = saved(kind);
    if (!GOODS[kind].each) return [id, id];
    // Taking the colour of the other player swaps them
    if (kind === "paint" && ids[1 - player] === id) ids[1 - player] = ids[player];
    ids[player] = id;
    return ids;
  }
  function use(kind, player, id) {
    if (!owns(kind, id)) return;
    const ids = replace(kind, player, id);
    Settings.set(GOODS[kind].saved, GOODS[kind].each ? ids : id);
  }

  return {
    REWARD,
    credits,
    owns,
    use,
    // The item in use by a player, or being tried on
    chosen(kind, player) {
      const ids = tried && tried.kind === kind ? replace(kind, tried.player, tried.id) : saved(kind);
      return ids[player];
    },
    isUsed: (kind, player, id) => saved(kind)[player] === id,
    tryOn: (item) => (tried = item),
    // Pays for an item and puts it to use; false if there are not enough credits
    buy(kind, player, id) {
      const { price } = GOODS[kind].items[id];
      if (owns(kind, id) || credits() < price) return false;
      Settings.set("credits", credits() - price);
      Settings.set("owned", [...owned(), kind + "-" + id]);
      use(kind, player, id);
      return true;
    },
    // Pays out for a finished match. botLevel: null if two people played.
    // me: the player at this computer (0 or 1) in an online match, null otherwise.
    // Returns { total, parts: [[label, credits]] }.
    reward({ goals, winner, botLevel, me }) {
      const human = (player) => (me === null ? !(botLevel && player === 1) : player === me);
      const scored = goals.filter(({ team, own }) => human(team) && !own).length;
      const parts = [["Match", REWARD.match]];
      if (scored) parts.push([scored === 1 ? "1 goal" : scored + " goals", scored * REWARD.goal]);
      if (!botLevel) {
        if (human(winner) || me === null) parts.push(["Win", REWARD.win]);
      }
      else if (human(winner)) parts.push([`Beat the ${botLevel} bot`, REWARD.beatBot[botLevel]]);
      const total = parts.reduce((sum, [, value]) => sum + value, 0);
      Settings.set("credits", credits() + total);
      return { total, parts };
    },
  };
})();
