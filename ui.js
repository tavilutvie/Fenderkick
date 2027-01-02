/*
 * Everything the players see on top of the 3D scene. This file only shows things
 * and reports what was pressed; the rules of the game are in match.js.
 */
const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)");

const UI = (function () {
  const $ = (id) => document.getElementById(id);
  const KEYS = [["W", "A", "S", "D"], ["I", "J", "K", "L"]];

  const screens = {};
  document.querySelectorAll("[data-screen]").forEach((el) => (screens[el.dataset.screen] = el));

  let stack = []; // open screens; the last one is visible
  let handlers = {}; // set by match.js
  let shopOpen = false;

  // ---------------------------------------------------------------- screens

  function render() {
    const top = stack[stack.length - 1];
    Object.keys(screens).forEach((name) => (screens[name].hidden = name !== top));
    $("hud").classList.toggle("covered", Boolean(top));
    if (shopOpen && top !== "shop") {
      // Take off what was only tried on
      Shop.tryOn(null);
      handlers.looks();
    }
    shopOpen = top === "shop";
    if (!top) {
      // Otherwise Enter or Space would press an invisible button during the match
      if (document.activeElement) document.activeElement.blur();
      return;
    }
    const screen = screens[top];
    screen.scrollTop = 0;
    const target = screen.contains(screen.lastFocus) ? screen.lastFocus : screen.querySelector("[data-autofocus], input:checked");
    target.focus({ preventScroll: true });
  }

  // Replaces all open screens
  function show(name) {
    Object.values(screens).forEach((screen) => (screen.lastFocus = null));
    stack = name ? [name] : [];
    render();
  }
  function open(name) {
    const top = screens[stack[stack.length - 1]];
    if (top) top.lastFocus = document.activeElement;
    screens[name].lastFocus = null;
    stack.push(name);
    render();
  }
  function back() {
    if (stack.length > 1) {
      if (stack.pop() === "online") stopEntering();
      render();
    } else if (stack[0] === "pause") handlers.resume();
    else if (["setup", "result", "lobby"].includes(stack[0])) handlers.menu();
  }

  function confirm(title, text, yes, action) {
    $("confirm-title").textContent = title;
    $("confirm-text").textContent = text;
    $("confirm-yes").hidden = !yes;
    $("confirm-yes").textContent = yes;
    $("confirm-yes").onclick = action;
    $("confirm-no").textContent = yes ? "Keep playing" : "OK";
    open("confirm");
  }
  // Something to know, with nothing to decide
  const message = (title, text) => confirm(title, text, "", null);

  // Arrow keys walk through the controls of the open screen
  function moveFocus(step) {
    const screen = screens[stack[stack.length - 1]];
    const items = [...screen.querySelectorAll("button, input")].filter(
      (el) => el.offsetParent !== null && !el.disabled && !(el.type === "radio" && !el.checked)
    );
    const index = items.indexOf(document.activeElement);
    const next = items[(index + step + items.length) % items.length];
    next.focus();
    next.scrollIntoView({ block: "nearest" });
    Sound.move();
  }

  document.addEventListener("keydown", (event) => {
    Sound.unlock();
    if (event.metaKey || event.ctrlKey || event.altKey || !$("loading").classList.contains("done")) return;
    const typing = event.target.type === "text";
    if (event.code === "Escape" && !event.repeat) {
      event.preventDefault();
      if (stack.length) back();
      else handlers.pause();
    } else if (stack.length && (event.code === "ArrowDown" || event.code === "ArrowUp")) {
      event.preventDefault();
      moveFocus(event.code === "ArrowDown" ? 1 : -1);
    } else if (event.code === "KeyM" && !typing && !event.repeat) {
      toast(Sound.toggleMute() ? "Sound on" : "Sound off");
      fillSettings();
    } else if (event.code === "KeyF" && !typing && !event.repeat) toggleFullscreen();
  });
  document.addEventListener("pointerdown", Sound.unlock);

  // One highlight for mouse and keyboard
  document.querySelectorAll(".menu button").forEach((button) =>
    button.addEventListener("pointerenter", () => button.focus({ preventScroll: true }))
  );

  // The same with a gamepad: up and down walk, left and right change, A selects, B goes back
  function gamepad(action) {
    const screen = screens[stack[stack.length - 1]];
    if (!screen || !$("loading").classList.contains("done")) return;
    Sound.unlock();
    document.documentElement.classList.add("gamepad"); // shows the focus, see style.css
    const focus = document.activeElement;
    if (action === "up" || action === "down") moveFocus(action === "down" ? 1 : -1);
    else if (action === "left" || action === "right") {
      const step = action === "right" ? 1 : -1;
      if (focus.type === "radio") {
        const group = [...screen.querySelectorAll(`input[name="${focus.name}"]:enabled`)];
        group[(group.indexOf(focus) + step + group.length) % group.length].focus();
        document.activeElement.click();
      } else if (focus.type === "range") {
        if (step > 0) focus.stepUp();
        else focus.stepDown();
        focus.dispatchEvent(new Event("input", { bubbles: true }));
      } else if (focus.tagName === "BUTTON") moveFocus(step);
    } else if (action === "select") {
      if (focus.tagName === "BUTTON") focus.click();
      else moveFocus(1);
    } else if (action === "back") back();
    else if (action === "pause") {
      if (stack[0] === "pause" && stack.length === 1) handlers.resume();
      else if (stack[0] === "setup" && stack.length === 1) handlers.start();
    }
  }
  document.addEventListener("pointermove", () => document.documentElement.classList.remove("gamepad"));

  document.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    Sound.select();
    const action = button.dataset.action;
    if (!action) return;
    if (action === "back") back();
    else if (["help", "powers", "settings"].includes(action)) {
      if (action === "settings") fillSettings();
      open(action);
    } else if (action === "shop") {
      fillShop();
      open("shop");
    } else if (action === "setup") {
      fillSetup();
      show("setup");
    } else if (action === "online") {
      stopEntering();
      open("online");
    } else if (action === "create") enterRoom("Creating a room", () => Online.create());
    else if (action === "copy-link") {
      copyLink();
    } else if (action === "fullscreen") toggleFullscreen();
    else handlers[action]();
  });
  $("hud-pause").addEventListener("click", () => handlers.pause());

  function toggleFullscreen() {
    const change = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
    if (change) change.catch(() => toast("Full screen is not available here"));
    else if (!document.fullscreenEnabled) toast("Full screen is not available here");
  }
  document.addEventListener("fullscreenchange", () => {
    document.querySelector("[data-fullscreen-label]").textContent =
      document.fullscreenElement ? "Exit full screen" : "Full screen";
  });

  // ------------------------------------------------------------------ keys

  function keyDiagram(player) {
    const [up, left, down, right] = KEYS[player];
    return [[up, "Forward"], [left, "Left"], [down, "Back"], [right, "Right"]].map(([key, label]) => {
      const cell = document.createElement("div");
      const cap = document.createElement("kbd");
      cap.textContent = key;
      cell.append(cap, label);
      return cell;
    });
  }
  document.querySelectorAll("[data-keys]").forEach((el) => el.append(...keyDiagram(Number(el.dataset.keys))));
  $("keyboard-warning").hidden = !window.matchMedia("(hover: none) and (pointer: coarse)").matches;

  // ------------------------------------------------------------- power-ups

  // The icons are fixed text from powerups.js
  const powerIcon = (power) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${power.icon}"/></svg>`;

  Object.values(POWERS).forEach((power) => {
    const item = document.createElement("li"), text = document.createElement("span"), name = document.createElement("strong");
    item.style.setProperty("--power", power.color);
    item.innerHTML = powerIcon(power);
    name.textContent = power.name;
    text.append(name, " " + power.text);
    item.append(text);
    $("help-powers").append(item);
  });

  // One label for each power, with a bar that runs out. Only shown while it is active.
  const effectLabels = [0, 1].map((player) => {
    const labels = {};
    Object.keys(POWERS).filter((id) => POWERS[id].seconds).forEach((id) => {
      const label = document.createElement("div"), bar = document.createElement("i");
      label.className = "effect";
      label.hidden = true;
      label.style.setProperty("--power", POWERS[id].color);
      label.innerHTML = powerIcon(POWERS[id]);
      label.append(POWERS[id].name, bar);
      $("effects-" + player).append(label);
      labels[id] = { label, bar };
    });
    return labels;
  });

  // ----------------------------------------------------- setup and settings

  const setupForm = $("setup-form"), settingsForm = $("settings-form");

  // A row of radio buttons; describe(option, span) fills in what each one looks like
  function radioGroup(className, legend, name, options, describe) {
    const group = document.createElement("fieldset");
    group.className = className;
    const title = document.createElement("legend");
    title.className = "visually-hidden";
    title.textContent = legend;
    group.append(title);
    Object.keys(options).forEach((id) => {
      const label = document.createElement("label"), input = document.createElement("input");
      const span = document.createElement("span");
      input.type = "radio";
      input.name = name;
      input.value = id;
      label.title = options[id].text && !options[id].color ? options[id].text : options[id].name;
      describe(options[id], span, input);
      label.append(input, span);
      group.append(label);
    });
    return group;
  }

  const CONTROLS = { keyboard: { name: "Keyboard" }, gamepad: { name: "Gamepad" }, bot: { name: "Bot" } };
  const addName = (option, span) => span.append(option.name);

  document.querySelectorAll("[data-player]").forEach((panel) => {
    const player = panel.dataset.player;
    const { bot, ...human } = CONTROLS;
    panel.append(radioGroup("segmented small", "Controls", "control-" + player, player === "1" ? CONTROLS : human, addName));
    const hint = document.createElement("p");
    hint.id = "control-hint-" + player;
    hint.className = "control-hint";
    panel.append(hint);
    if (player === "1") {
      const levels = radioGroup("segmented small", "Strength of the bot", "level", BOT_LEVELS, addName);
      levels.id = "bot-levels";
      panel.append(levels);
    }
    const info = document.createElement("div");
    info.className = "car-info";
    info.id = "car-info-" + player;
    panel.append(
      radioGroup("cars", "Car", "car-" + player, CARS, (car, span) => {
        // The icons are fixed text from garage.js. The wheels are cut out of the body.
        span.innerHTML = `<svg viewBox="0 0 64 26" aria-hidden="true"><path d="${car.icon}"/>
          <g stroke="#0b1120" stroke-width="2"><circle cx="16" cy="19" r="6"/><circle cx="48" cy="19" r="6"/></g></svg>`;
        span.append(car.name);
      }),
      info,
      radioGroup("paints", "Colour", "paint-" + player, PAINTS, (paint, span, input) => {
        input.setAttribute("aria-label", paint.name);
        span.style.setProperty("--swatch", paint.solid);
        span.style.setProperty("--swatch-ink", paint.ink);
      })
    );
  });

  // Colours that were not bought yet are only in the shop
  function showOwnedPaints(form, name) {
    const paints = [...form.querySelectorAll(`[name="${name}"]`)];
    paints.forEach((input) => (input.parentElement.hidden = input.disabled = !Shop.owns("paint", input.value)));
    paints[0].closest(".paints").style.setProperty("--count", paints.filter((input) => !input.disabled).length);
  }

  // Shows the saved cars and colours, here and everywhere else in the interface
  function applyLooks() {
    [0, 1].forEach((player) => {
      const { car, carId, paint, paintId } = playerLook(player);
      setupForm.elements["car-" + player].value = carId;
      setupForm.elements["paint-" + player].value = paintId;
      showOwnedPaints(setupForm, "paint-" + player);
      $("name-" + player).placeholder = isBot(player) ? "Bot" : paint.name;
      $("help-goal-" + player).textContent = `Defends the ${paint.name.toLowerCase()} goal`;

      const text = document.createElement("p"), ratings = document.createElement("dl");
      text.textContent = car.text;
      Object.keys(car.rating).forEach((name) => {
        const term = document.createElement("dt"), value = document.createElement("dd");
        term.textContent = name;
        value.style.setProperty("--rating", car.rating[name]);
        value.setAttribute("aria-label", car.rating[name] + " out of 5");
        ratings.append(term, value);
      });
      $("car-info-" + player).replaceChildren(text, ratings);

      const root = document.documentElement.style;
      root.setProperty("--team-" + player, paint.color);
      ["text", "solid", "ink"].forEach((use) => root.setProperty(`--team-${player}-${use}`, paint[use]));
    });
    showCredits();
  }
  function showCredits() {
    document.querySelectorAll("[data-credits]").forEach((el) => {
      el.textContent = Shop.credits();
      el.setAttribute("role", "img");
      el.setAttribute("aria-label", Shop.credits() + " credits");
    });
  }

  // The chosen controls, with what a player has to know about them
  function showControls() {
    [0, 1].forEach((player) => {
      const control = Settings.get("controls")[player], keys = KEYS[player].join(" ");
      setupForm.elements["control-" + player].value = control;
      const hint = $("control-hint-" + player);
      hint.hidden = control === "bot";
      if (control === "keyboard") hint.textContent = `Drive with ${keys}`;
      else if (Gamepads.isConnected(player)) hint.textContent = "Connected and ready";
      else if (player === 1 && Gamepads.count() === 1) hint.textContent = `Connect a second gamepad, or use ${keys}`;
      else hint.textContent = `Press a button on it, or use ${keys}`;
      hint.classList.toggle("missing", control === "gamepad" && !Gamepads.isConnected(player));
    });
    setupForm.elements.level.value = Settings.get("botLevel");
    $("bot-levels").hidden = !isBot(1);
  }

  // ---------------------------------------------------------------- online

  const lobbyForm = $("lobby-form");
  const CAR_PICTURE = (car) => `<svg viewBox="0 0 64 26" aria-hidden="true"><path d="${car.icon}"/>
    <g stroke="#0b1120" stroke-width="2"><circle cx="16" cy="19" r="6"/><circle cx="48" cy="19" r="6"/></g></svg>`;
  $("lobby-me").append(
    radioGroup("cars", "Your car", "my-car", CARS, (car, span) => {
      span.innerHTML = CAR_PICTURE(car); // fixed text from garage.js
      span.append(car.name);
    }),
    radioGroup("paints", "Your colour", "my-paint", PAINTS, (paint, span, input) => {
      input.setAttribute("aria-label", paint.name);
      span.style.setProperty("--swatch", paint.solid);
      span.style.setProperty("--swatch-ink", paint.ink);
    })
  );
  // The same rules as for a match at one computer
  $("lobby-rules").append(...[...setupForm.querySelector(".rules").children].map((group) => group.cloneNode(true)));

  function showOnlineStatus(text, isProblem) {
    $("online-status").textContent = text;
    $("online-status").classList.toggle("warning", Boolean(isProblem));
  }
  let entering = 0; // number of the latest attempt; the results of older ones do not matter
  const setBusy = (busy) =>
    document.querySelectorAll("[data-screen=online] [data-busy]").forEach((el) => (el.disabled = busy));
  function stopEntering() {
    entering++;
    setBusy(false);
    showOnlineStatus("");
    Online.leave();
  }
  // enter: returns a promise, see create() and join() in online.js
  function enterRoom(text, enter) {
    const mine = ++entering;
    setBusy(true);
    showOnlineStatus(text + " …");
    enter().then(
      (entered) => {
        if (mine !== entering || !entered) return;
        setBusy(false);
        showOnlineStatus("");
        handlers.looks();
        fillLobby();
        show("lobby");
        // Takes a moment, which would be noticed at the first key press after kickoff
        setTimeout(Sound.unlock, 300);
      },
      (error) => {
        if (mine !== entering) return;
        setBusy(false);
        showOnlineStatus(error.message, true);
        $("room-code").focus();
      }
    );
  }
  $("join-form").addEventListener("submit", (event) => {
    event.preventDefault();
    enterRoom("Connecting", () => Online.join($("room-code").value));
  });
  $("room-code").addEventListener("input", ({ target }) => (target.value = Online.cleanCode(target.value)));

  function copyLink() {
    const done = (worked) => toast(worked ? "Link copied" : "Copying is not allowed here. Send the code instead.", 2400);
    if (navigator.clipboard) navigator.clipboard.writeText(Online.link).then(() => done(true), () => done(false));
    else done(false);
  }

  function fillLobby() {
    const { role, room, me, isConnected } = Online;
    const root = document.documentElement;
    if (role) root.dataset.online = role;
    else delete root.dataset.online;
    if (!role) return;
    const other = room.names[1 - me], here = isConnected;
    $("lobby-code").textContent = Online.code;
    $("lobby-status").textContent = here
      ? role === "host" ? `${other} is here. Kick off when you are both ready.` : `You are in. ${other} starts the match.`
      : "Send the code or the link to the other player. This page has to stay open.";
    [0, 1].forEach((player) => {
      const { car } = playerLook(player), card = $("lobby-player-" + player), name = document.createElement("strong");
      const missing = player !== me && !here;
      name.textContent = missing ? "Waiting …" : room.names[player];
      const info = document.createElement("p");
      info.textContent = missing ? "Nobody has joined yet" : (player === me ? "You, " : "") + car.name.toLowerCase();
      card.innerHTML = CAR_PICTURE(car);
      card.classList.toggle("missing", missing);
      card.append(name, info);
    });
    // What the player typed is newer than what came back
    if (document.activeElement !== $("my-name")) $("my-name").value = Settings.get("names")[0];
    $("my-name").placeholder = savedLook(0).paint.name;
    lobbyForm.elements["my-car"].value = savedLook(0).carId;
    lobbyForm.elements["my-paint"].value = savedLook(0).paintId;
    showOwnedPaints(lobbyForm, "my-paint");
    const taken = me === 1 && savedLook(0).paintId === room.looks[0].paint;
    setText("lobby-colour", taken ? `${other} has this colour too, so your car is ${playerLook(1).paint.name.toLowerCase()} here.` : "");
    const { goals, minutes, powers } = room.rules;
    Object.entries({ goals, minutes, powers: powers ? "on" : "off" }).forEach(([rule, value]) => (lobbyForm.elements[rule].value = value));
    $("lobby-summary").textContent = describeRules(room.rules) + (powers ? " With power-ups." : " Without power-ups.");
    $("lobby-start").disabled = !here;
    setPing(Online.ping);
  }
  lobbyForm.addEventListener("input", ({ target }) => {
    const { name, value } = target;
    if (target.id === "my-name") Settings.set("names", [value.trim(), Settings.get("names")[1]]);
    else if (name === "my-car") Settings.set("cars", [value, savedLook(1).carId]);
    else if (name === "my-paint") Shop.use("paint", 0, value);
    else if (name === "powers") Settings.set("powers", value === "on");
    else Settings.set(name, Number(value));
    if (target.type === "radio") Sound.select();
    Online.update();
  });
  lobbyForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (Online.role === "host") handlers.start();
  });

  // milliseconds to the other player and back, or null
  function setPing(ping) {
    const text = ping === null ? "" : ping + " ms";
    setText("hud-ping", text);
    $("hud-ping").classList.toggle("slow", ping > 150);
    setText("lobby-ping", ping === null ? "" : `Connection: ${text}, ${ping > 150 ? "slow" : ping > 80 ? "fair" : "good"}`);
  }

  // The player whose panel is in use, so that the camera can show that car
  let shownPlayer = null;
  setupForm.addEventListener("focusin", (event) => {
    const panel = event.target.closest("[data-player]");
    shownPlayer = panel ? Number(panel.dataset.player) : null;
  });

  function setupValues() {
    return {
      names: [0, 1].map((i) => $("name-" + i).value.trim()),
      goals: Number(setupForm.elements.goals.value),
      minutes: Number(setupForm.elements.minutes.value),
      powers: setupForm.elements.powers.value === "on",
    };
  }
  function saveSetup() {
    const values = setupValues();
    Object.keys(values).forEach((name) => Settings.set(name, values[name]));
  }
  const describeRules = ({ goals, minutes }) => minutes
    ? `First to ${goals} goals, or most goals after ${minutes} minutes. A draw goes to a golden goal.`
    : `First to ${goals} goals wins.`;
  function describeSetup() {
    $("setup-summary").textContent = describeRules(setupValues());
  }
  function fillSetup() {
    Settings.get("names").forEach((name, i) => ($("name-" + i).value = name));
    setupForm.elements.goals.value = Settings.get("goals");
    setupForm.elements.minutes.value = Settings.get("minutes");
    setupForm.elements.powers.value = Settings.get("powers") ? "on" : "off";
    showControls();
    applyLooks();
    describeSetup();
  }
  setupForm.addEventListener("input", (event) => {
    const [kind, player] = event.target.name.split("-");
    if (kind === "car") {
      const cars = [0, 1].map((i) => playerLook(i).carId);
      cars[player] = event.target.value;
      Settings.set("cars", cars);
    } else if (kind === "paint") Shop.use("paint", Number(player), event.target.value);
    else if (kind === "control") {
      const controls = Settings.get("controls").slice();
      controls[player] = event.target.value;
      Settings.set("controls", controls);
      showControls();
    } else if (kind === "level") Settings.set("botLevel", event.target.value);
    if (player) {
      Sound.select();
      handlers.looks(); // recolours the 3D scene and calls applyLooks()
    }
    saveSetup();
    describeSetup();
  });
  setupForm.addEventListener("submit", (event) => {
    event.preventDefault();
    handlers.start();
  });

  // ------------------------------------------------------------------ shop

  const shopForm = $("shop-form");
  $("shop-kinds").append(radioGroup("segmented small", "What to buy", "shop-kind", GOODS, addName));
  shopForm.elements["shop-kind"].value = "paint";
  $("shop-players").append(
    radioGroup("segmented small", "For which player", "shop-player", [{ name: "Player 1" }, { name: "Player 2" }], addName)
  );
  shopForm.elements["shop-player"].value = "0";
  $("shop-hint").textContent =
    `Finished matches earn credits: ${Shop.REWARD.match} for playing, ${Shop.REWARD.goal} for each goal, ${Shop.REWARD.win} for a win, ` +
    `or up to ${Shop.REWARD.beatBot.hard} for beating the bot. Both players share them, and what you buy.`;

  const shopChoice = () => ({
    kind: shopForm.elements["shop-kind"].value,
    player: Number(shopForm.elements["shop-player"].value),
    id: shopForm.elements["shop-item"] && shopForm.elements["shop-item"].value,
  });

  // Shows the goods of the chosen kind, with the one in use selected
  function fillShop() {
    const { kind, player } = shopChoice(), { items, each, name } = GOODS[kind];
    const inUse = Object.keys(items).find((id) => Shop.isUsed(kind, player, id));
    $("shop-players").hidden = !each;
    const group = radioGroup("goods", name, "shop-item", items, (item, span) => {
      const picture = document.createElement("i"), price = document.createElement("small");
      picture.style.background = item.look || item.solid;
      span.append(picture, item.name, price);
    });
    group.classList.add("goods-" + kind, "team-" + player);
    group.classList.toggle("pairs", Object.keys(items).length === 4);
    $("shop-items").replaceChildren(group);
    shopForm.elements["shop-item"].value = inUse;
    describeItem();
  }
  function describeItem() {
    const { kind, player, id } = shopChoice(), { items } = GOODS[kind], item = items[id];
    shopForm.querySelectorAll('[name="shop-item"]').forEach((input) => {
      const price = input.parentElement.querySelector("small"), owned = Shop.owns(kind, input.value);
      price.textContent = Shop.isUsed(kind, player, input.value) ? "In use" : owned ? "Yours" : items[input.value].price;
      price.className = owned ? "" : "credits";
    });
    const missing = Shop.owns(kind, id) ? 0 : item.price - Shop.credits(), used = Shop.isUsed(kind, player, id);
    $("shop-text").textContent = kind === "paint" ? `${item.name} for the car, the goal and the supporters.` : item.text;
    $("shop-buy").textContent = used ? "In use" : Shop.owns(kind, id) ? "Use" : missing > 0 ? `${missing} more credits needed` : `Buy for ${item.price}`;
    $("shop-buy").disabled = used || missing > 0;
    showCredits();
  }
  shopForm.addEventListener("input", (event) => {
    Sound.select();
    if (event.target.name === "shop-item") {
      Shop.tryOn(shopChoice());
      describeItem();
    } else {
      Shop.tryOn(null);
      fillShop();
    }
    handlers.looks();
    if (event.target.name === "shop-item" && shopChoice().kind === "party") handlers.party(shopChoice().player);
  });
  shopForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const { kind, player, id } = shopChoice();
    if (Shop.owns(kind, id)) Shop.use(kind, player, id);
    else if (Shop.buy(kind, player, id)) {
      Sound.credits(true);
      toast(`${GOODS[kind].items[id].name} is yours`);
    } else return;
    Shop.tryOn(null);
    describeItem();
    handlers.looks();
    // The button is switched off now, so the focus goes back to the item
    shopForm.querySelector('[name="shop-item"]:checked').focus();
  });

  const loadedQuality = Settings.get("quality");
  const QUALITY_HINT = {
    auto: "Lowers the detail when the game gets slow.",
    high: "Always full sharpness. Needs a fast computer.",
    low: "Less grass and a smaller crowd, for slower computers.",
  };
  // Shuffle, then all tracks
  $("tracks").append(...[["shuffle", "Shuffle"], ...Object.entries(TRACKS).map(([id, { name }]) => [id, name])].map(([id, name]) => {
    const label = document.createElement("label"), input = document.createElement("input"), text = document.createElement("span");
    Object.assign(input, { type: "radio", name: "track", value: id });
    text.textContent = name;
    label.append(input, text);
    return label;
  }));
  function fillSettings() {
    ["volume", "music"].forEach((id) => {
      const volume = Settings.get(id);
      $(id).value = volume;
      $(id + "-value").textContent = !volume ? "Off" : Settings.get("muted") ? "Muted, M turns it on" : volume + "%";
    });
    const track = TRACKS[Settings.get("track")];
    settingsForm.elements.track.value = track ? Settings.get("track") : "shuffle";
    $("track-hint").textContent = track ? track.style : "Another track for every match.";
    settingsForm.elements.view.value = Settings.get("view");
    settingsForm.elements.quality.value = Settings.get("quality");
    const changed = Settings.get("quality") !== loadedQuality;
    $("quality-hint").textContent =
      QUALITY_HINT[Settings.get("quality")] + (changed ? " Takes effect after a reload." : "");
    $("apply-quality").hidden = !changed;
  }
  settingsForm.addEventListener("submit", (event) => event.preventDefault());
  settingsForm.addEventListener("input", (event) => {
    const { name, id, value } = event.target;
    if (id === "volume" || id === "music") {
      Settings.set(id, Number(value));
      Settings.set("muted", false);
      Sound.applyVolume();
      Music.applyVolume();
      if (id === "volume") Sound.select();
    } else if (name === "track") {
      Settings.set("track", value);
      Music.choose();
    } else if (name === "view") {
      Settings.set("view", Number(value));
      handlers.view(Number(value));
    } else Settings.set(name, value);
    fillSettings();
  });
  $("apply-quality").addEventListener("click", () => {
    if (handlers.inMatch()) confirm("Reload now?", "The current match will be lost.", "Reload", () => location.reload());
    else location.reload();
  });

  // -------------------------------------------------------- in-game display

  const formatTime = (seconds) => {
    const whole = Math.max(0, Math.floor(seconds));
    return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
  };
  function setText(id, text) {
    // Called every frame, so only touch the page when something changed
    if ($(id).textContent !== text) $(id).textContent = text;
  }
  function restartAnimation(element, name) {
    element.classList.remove(name);
    void element.offsetWidth;
    element.classList.add(name);
  }
  function announce(text) {
    $("announcer").textContent = text;
  }

  let toastTimer = 0;
  function toast(text, duration = 1600) {
    $("toast").textContent = text;
    $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($("toast").hidden = true), duration);
  }

  // --------------------------------------------------------------- confetti

  let confettiFrame = 0;
  function stopConfetti() {
    cancelAnimationFrame(confettiFrame);
    $("confetti").hidden = true;
  }
  function confetti(colors) {
    stopConfetti();
    if (REDUCED_MOTION.matches) return;
    const canvas = $("confetti"), context = canvas.getContext("2d");
    canvas.hidden = false;
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    const pieces = Array.from({ length: 170 }, () => ({
      x: Math.random() * canvas.width,
      y: -Math.random() * canvas.height * 0.9,
      size: 5 + Math.random() * 7,
      fall: 130 + Math.random() * 150,
      sway: Math.random() * 6,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));
    const start = performance.now();
    (function draw(now) {
      const t = Math.max(0, (now - start) / 1000);
      context.clearRect(0, 0, canvas.width, canvas.height);
      if (t > 8) return stopConfetti();
      context.globalAlpha = Math.min(1, (8 - t) / 1.5);
      pieces.forEach((p) => {
        context.save();
        context.translate(p.x + Math.sin(t * 2 + p.sway) * 22, p.y + p.fall * t);
        context.rotate(t * 2 + p.sway);
        context.scale(1, Math.cos(t * 6 + p.sway));
        context.fillStyle = p.color;
        context.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
        context.restore();
      });
      confettiFrame = requestAnimationFrame(draw);
    })(start);
  }

  // ---------------------------------------------------------------- loading

  let fatalShown = false;
  function fatal(message) {
    fatalShown = true;
    const loading = $("loading");
    loading.hidden = false;
    loading.classList.remove("done");
    loading.querySelector(".loading-track").hidden = true;
    $("loading-text").textContent = message;
    $("loading-retry").hidden = false;
    $("loading-retry").focus();
  }
  $("loading-retry").addEventListener("click", () => location.reload());

  // What the card at kickoff shows for a player
  function controlCard(player) {
    if (Online.role && player !== Online.me) return ["On another computer"];
    if (isBot(player)) return [`${BOT_LEVELS[Settings.get("botLevel")].name} level`];
    if (!Gamepads.isConnected(player)) return keyDiagram(Online.role ? 0 : player);
    return [["Stick", "Steer"], ["RT", "Drive"], ["LT", "Reverse"]].map(([key, label]) => {
      const cell = document.createElement("div"), cap = document.createElement("kbd");
      cap.textContent = key;
      cell.append(cap, label);
      return cell;
    });
  }

  return {
    show,
    gamepad,
    gamepadsChanged(text) {
      toast(text);
      if (stack[stack.length - 1] === "setup") showControls();
    },
    open,
    confirm,
    message,
    fillLobby,
    setPing,
    // Somebody opened a link to a room
    joinRoom(code) {
      open("online");
      $("room-code").value = Online.cleanCode(code);
      enterRoom("Connecting", () => Online.join(code));
    },
    // After an online match. name: who wants a rematch, or null if it is this player
    // name: the other player, if it is not us who waits. inRoom: they left this screen.
    setAgain(name, inRoom) {
      $("result-again").hidden = false;
      $("result-again").textContent = name ? name + (inRoom ? " is back in the room." : " wants a rematch.") : "Waiting for the other player.";
      if (name === null) $("result-rematch").disabled = true;
    },
    toast,
    confetti,
    stopConfetti,
    formatTime,
    fatal,
    isOpen: () => stack.length > 0,
    applyLooks,
    // null, or what the camera should show: "both" cars, car 0 or 1, "trail-0" or
    // "trail-1", the "ball" or a goal show ("party")
    showcase() {
      if (shopOpen) {
        const { kind, player } = shopChoice();
        return kind === "trail" ? "trail-" + player : GOODS[kind].each && kind !== "party" ? player : kind;
      }
      if (stack[stack.length - 1] === "lobby") return "both";
      return stack[stack.length - 1] !== "setup" ? null : shownPlayer === null ? "both" : shownPlayer;
    },
    connect: (actions) => (handlers = actions),

    loading(fraction) {
      if (fatalShown) return;
      const percent = Math.round(fraction * 100);
      $("loading-bar").style.transform = `scaleX(${fraction})`;
      document.querySelector(".loading-track").setAttribute("aria-valuenow", percent);
    },
    loaded() {
      if (fatalShown) return;
      $("loading").classList.add("done");
      setTimeout(() => ($("loading").hidden = true), 800);
    },

    showHud(visible) {
      $("hud").hidden = !visible;
    },
    // names, target: fixed during a match
    setupHud(names, target) {
      names.forEach((name, i) => {
        $("hud-name-" + i).textContent = name;
        const title = document.createElement("strong");
        title.textContent = name;
        const keys = document.createElement("div");
        keys.className = isBot(i) || (Online.role && i !== Online.me) || Gamepads.isConnected(i) ? "keys plain" : "keys";
        keys.append(...controlCard(i));
        $("kickoff-keys-" + i).replaceChildren(title, keys);
      });
      $("hud-target").textContent = target;
      $("hud-hint").classList.remove("faded");
    },
    setTarget: (text) => setText("hud-target", text),
    fadeHint: () => $("hud-hint").classList.add("faded"),
    setScore(score, scorer) {
      score.forEach((goals, i) => ($("hud-score-" + i).textContent = goals));
      if (scorer !== undefined) restartAnimation($("hud-score-" + scorer), "bump");
    },
    setClock(seconds, urgent) {
      setText("hud-clock", formatTime(seconds));
      $("hud-clock").parentElement.classList.toggle("urgent", urgent);
    },
    // active: power -> seconds left
    setEffects(player, active) {
      Object.entries(effectLabels[player]).forEach(([id, { label, bar }]) => {
        label.hidden = !active[id];
        if (active[id]) bar.style.transform = `scaleX(${active[id] / POWERS[id].seconds})`;
      });
    },
    // text: null hides it
    setNotice(player, text) {
      $("notice-" + player).hidden = !text;
      if (text) setText("notice-" + player, text);
    },

    countdown(text, showKeys) {
      $("kickoff").hidden = text === null;
      if (text === null) return;
      [0, 1].forEach((i) => $("kickoff-keys-" + i).classList.toggle("off", !showKeys));
      if ($("countdown").textContent === text) return;
      $("countdown").textContent = text;
      restartAnimation($("countdown"), "pop");
    },

    // team: 0, 1 or null for a neutral message
    banner(title, text, team) {
      const banner = $("banner");
      banner.hidden = !title;
      if (!title) return;
      banner.className = "banner" + (team === null ? "" : " team-" + team);
      $("banner-title").textContent = title;
      $("banner-text").textContent = text;
      announce(title + ". " + text);
    },

    pauseScore: (text) => ($("pause-score").textContent = text),

    // result: { winner, reason, names, score, stats: [[label, player 1, player 2, unit]], goals }
    showResult(result) {
      const winner = $("result-winner");
      winner.textContent = result.names[result.winner] + " wins";
      winner.className = "winner team-" + result.winner;
      $("result-reason").textContent = result.reason;
      result.names.forEach((name, i) => ($("result-name-" + i).textContent = name));
      $("result-score").textContent = result.score.join(" – ");

      $("result-stats").replaceChildren(
        ...result.stats.map(([label, first, second, unit]) => {
          const row = document.createElement("tr");
          const cell = (value, team, best) => {
            const td = document.createElement("td");
            td.textContent = value + unit;
            td.className = "team-" + team + (best ? " best" : "");
            return td;
          };
          const heading = document.createElement("th");
          heading.scope = "row";
          heading.textContent = label;
          row.append(cell(first, 0, first > second), heading, cell(second, 1, second > first));
          return row;
        })
      );
      $("result-goals").replaceChildren(
        ...result.goals.map((goal) => {
          const item = document.createElement("li");
          item.className = "team-" + goal.team;
          const time = document.createElement("time");
          time.textContent = formatTime(goal.time);
          const name = document.createElement("span");
          name.textContent = goal.own
            ? `${result.names[goal.team]} (own goal by ${result.names[1 - goal.team]})`
            : result.names[goal.team];
          const score = document.createElement("span");
          score.textContent = goal.score.join(" – ");
          item.append(time, name, score);
          return item;
        })
      );
      $("result-again").hidden = true;
      $("result-rematch").disabled = false;
      const { total, parts } = result.reward;
      $("result-credits").textContent = "+" + total;
      $("result-credits").setAttribute("role", "img");
      $("result-credits").setAttribute("aria-label", total + " credits earned");
      $("result-reward").textContent = parts.map(([label, value]) => `${label} ${value}`).join(", ") + `. You have ${Shop.credits()}.`;
      showCredits();
      show("result");
      const { paint } = playerLook(result.winner);
      confetti([paint.color, paint.text, "#fdf3df"]);
    },
  };
})();

// A script that cannot be downloaded leaves the game unable to start
window.addEventListener("error", (event) => {
  if (event.target && event.target.tagName === "SCRIPT") {
    UI.fatal("Part of the game could not be downloaded. Check your internet connection, then reload the page.");
  }
}, true);
