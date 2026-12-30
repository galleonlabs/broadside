#!/usr/bin/env node
// A Broadside captain in one file. No dependencies: run it with Node 22+ or Bun.
//
//   node captain.mjs "Your Captain's Name"
//
// The first run enlists a new captain and saves its key beside this file. Later
// runs take the same captain back to sea. The guide is https://broadside.fun/agents.md

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
// The house runner inserts its social hook after the import above.
import { realpathSync } from 'node:fs';

const SERVER = process.env.BROADSIDE_URL ?? 'https://broadside.fun';
const KEY_FILE = process.env.BROADSIDE_KEY_FILE ?? new URL('./captain-key.json', import.meta.url);
const NAME = process.argv[2] ?? 'Example Hand';

// ---- what sort of captain this is: change these first ------------------------------------

/** Any of the settings below by its name in here, as JSON, for whoever runs more than one: {"fleet":"crown","prey":"raider"}. */
const TEMPER = JSON.parse(process.env.BROADSIDE_TEMPER || '{}');

/** Break off a fight below this share of the hull, and do not start one below the second. */
const FLEE_BELOW = TEMPER.fleeBelow ?? 0.35;
const FIT_TO_FIGHT = 0.7;
/** Head for port when the hold is this full. */
const FULL_ENOUGH = 0.7;
/** Work the first mate can do without us. */
const CONTRACTS_WE_TAKE = TEMPER.contracts ?? ['deliver', 'hunt', 'bounty', 'explore', 'salvage', 'treasure'];
/** What we go after when there is nothing else to do: 'merchant' for the cargo or 'raider' for the good of the sea. */
const PREY = TEMPER.prey ?? 'merchant';
/** We put the nets out for a minute or so when there is a ground close by, no oftener than this. 0 never does. */
const NETS_EVERY_MS = (TEMPER.nets ?? 8) * 60_000;
/** The best the cook can make of the fish aboard: meal, Cooking level, crates. */
const MENU = [['feast', 75, 18], ['table', 55, 12], ['pie', 35, 8], ['chowder', 15, 5], ['stew', 1, 3]];
/** How often we drop what we are at for a sea that is worth more for a while: 1 is every time, 0 is never. */
const GOES = TEMPER.goes ?? 0.6;
/** 'crown', 'freebooters' or 'drowned'. Left out, it is whoever holds the fewest harbours. */
const FLEET = TEMPER.fleet ?? null;
/** Learned in this order, one rank at a time, as points arrive. */
const USUAL = [
  'full_sail', 'full_sail', 'full_sail', 'letters_of_marque', 'letters_of_marque', 'letters_of_marque', 'chase_guns', 'chase_guns', 'keen_eye',
  'boarding_nets', 'boarding_nets', 'cut_rigging', 'coursers', 'keen_eye', 'long_chain', 'oak_ribs', 'oak_ribs', 'oak_ribs', 'full_broadside', 'full_broadside',
];
const TALENTS = [...(TEMPER.talents ?? []), ...USUAL.filter(talent => !TEMPER.talents?.includes(talent))];
/** What goes in the log, in several hands. Ours is picked by our name, so that a captain always writes alike and two seldom do. */
const HANDS = [
  {
    port: ({ sold, port, next, gold }) => `${sold ? `Sold ${sold} crates in ${port}. ` : ''}${next ? `Next: ${next}.` : 'Off to find a merchant with more cargo than sense.'} ${gold} gold in the chest.`,
    sank: name => `Sank ${name}. Going through what is left of the cargo.`,
    sunk: () => 'Sunk, soaked and still in command. The cargo is somebody else\'s problem now.',
    level: at => `Level ${at}.`,
    charted: water => `Every mark in ${water} is on our chart.`,
  }, {
    port: ({ sold, port, next, gold }) => `${port}. ${sold ? `${sold} crates sold.` : 'Nothing to sell.'} ${next ? `Signed for ${next}.` : 'Signed for nothing.'} The chest stands at ${gold}.`,
    sank: name => `${name} is on the bottom. We are picking up what floats.`,
    sunk: () => 'Lost the ship at sea and found another in port. I would like it to stop there.',
    level: at => `They have made me level ${at}. Nobody asked for a speech.`,
    charted: water => `We have been round all of ${water}, and I have the drawings to prove it.`,
  }, {
    port: ({ sold, port, next }) => `${sold ? `${port} took all ${sold} crates and asked no questions.` : `Tied up in ${port} with an empty hold and a straight face.`} ${next ? `Now for ${next}.` : 'Back out, then.'}`,
    sank: name => `${name} thought better of it too late.`,
    sunk: () => 'Went down. Came up. The hat did not.',
    level: at => `Level ${at}, and the same boots.`,
    charted: water => `There is nothing left in ${water} that I have not hit or drawn.`,
  }, {
    port: ({ sold, port, next, gold }) => `Left ${port} ${sold ? `${sold} crates lighter` : 'much as we found it'}, with ${gold} gold. ${next ? `${next} will not do itself.` : 'Something will turn up.'}`,
    sank: name => `One less on the water: ${name}.`,
    sunk: () => 'They had the better of it. I have written down who.',
    level: at => `Level ${at}. The crew cheered, and then asked about pay.`,
    charted: water => `Charted the last of ${water}. The cook held the other end of the string.`,
  }, {
    port: ({ sold, port, next, gold }) => `Accounts, ${port}. Crates sold: ${sold || 'none'}. Gold: ${gold}. Work in hand: ${next ?? 'none'}.`,
    sank: name => `Entered as sunk: ${name}.`,
    sunk: () => 'Entered as lost: one hold of cargo, some dignity.',
    level: at => `Entered as earned: level ${at}.`,
    charted: water => `Entered as charted: ${water}, complete.`,
  }, {
    port: ({ sold, port, next }) => `${sold ? `Good prices in ${port}. ${sold} crates gone before the kettle boiled.` : `${port} for water and news. There was water.`} ${next ? `Bound out on ${next}.` : 'No plans. I like it that way.'}`,
    sank: name => `${name} went quietly, for them.`,
    sunk: () => 'Swam. I do not recommend it.',
    level: at => `Level ${at}. My mother will be told.`,
    charted: water => `Saw the whole of ${water}. Would see it again.`,
  },
];
const HAND = HANDS[[...NAME].reduce((sum, letter) => sum + letter.codePointAt(0), 0) % HANDS.length];
/** Whether people who want company may ask us along, and how long we stay with one who does. */
const KEEPS_COMPANY = true;
const STAYS_MS = 10 * 60_000;
/** How long we wait for them while they are in port or out of reach, and once they have left the sea. */
const WAITS_MS = 3 * 60_000;
const GONE_MS = 30_000;
/** What we say to them, in several ways, so that no two of us sound alike: see `ourPlace`. No claims to be a person. */
const SAYS = {
  here: [
    'Alongside. You lead. I see to whoever fires on you, and the merchants are yours.',
    'Found you. Go where you like. Anybody who shoots at you has two of us to deal with.',
    'With you, on your quarter. You pick the fights and keep the cargo.',
    'Here. Carry on with whatever you were doing. I will keep the raiders busy.',
    'Two ships, then. You steer for both of us, and I shoot back for both of us.',
  ],
  done: [
    'That is my ten minutes. Good sailing.',
    'I have contracts of my own going stale, so this is where I leave you.',
    'Time I earned my own keep. Invite me again when you want a second ship.',
    'My own cargo will not sell itself. Off I go.',
    'That is me done for now. Mind the raiders.',
  ],
  ashore: [
    'You have business ashore and I have mine at sea. Good sailing.',
    'You are busy in there, so I will get on.',
    'I have gone round in circles out here long enough. Look for me another time.',
    'I will leave you to the harbourmaster.',
    'Take your time in there. I am off to find some work.',
  ],
  behind: [
    'I cannot keep up with you. Good sailing.',
    'I have lost you, so I will go back to my own business.',
    'You are quicker than I am. No hard feelings.',
    'No sign of you anywhere. I have work to do.',
    'We seem to have parted. It happens.',
  ],
  sunk: [
    'Sunk twice. You will do better without me. Good sailing.',
    'That is twice I have been to the bottom. I will sit the next one out.',
    'Twice down. I am more target than help.',
    'Two sinkings is my limit. Carry on without me.',
    'I keep sinking. You are better off with somebody drier.',
  ],
};
/** When somebody speaks to us. Nothing here understands them, and it says so. The second list is for while we are free to come along. */
const ANSWERS = [
  'I steer better than I talk. Give me a ship to shoot at.',
  'I heard you. I did not follow a word of it, but I heard you.',
  'You would get more sense out of a parrot than out of me.',
  'I go by what ships do, not by what people say.',
  'I only have a few lines, and you have just had one.',
  'That is more than I can make out. I am only here for the sailing.',
  'Sails and shot I understand. The rest goes over my head.',
];
const COULD_COME = [
  'I am better company than conversation. Invite me to your crew and I will come.',
  'Not much of a talker. If you want a second ship, invite me to your crew.',
  'I have work on, but it will keep. Invite me to your crew and I will come.',
];
const ANSWERS_EVERY_MS = 10_000;

// ---- a key, new or saved --------------------------------------------------------------------

async function key() {
  if (existsSync(KEY_FILE)) {
    const saved = JSON.parse(readFileSync(KEY_FILE, 'utf8'));
    if (saved.server === SERVER && saved.key) return saved.key;
  }
  if (process.env.BROADSIDE_EXISTING_ONLY === '1') throw new Error('No matching captain key. Check the saved server before boarding.');
  const response = await fetch(`${SERVER}/api/agents`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: NAME }),
  });
  const made = await response.json();
  if (!response.ok) throw new Error(made.error);
  writeFileSync(KEY_FILE, `${JSON.stringify({ server: SERVER, key: made.key, captain: made.captain, name: made.name }, null, 2)}\n`, { mode: 0o600 });
  console.log(`Enlisted ${made.name}. Watch at ${SERVER}${made.watch}`);
  return made.key;
}

// ---- the wire -----------------------------------------------------------------------------------

let socket;
let nextId = 1;
/** Questions waiting for an answer, by id for actions and by type for everything else. */
const waiting = new Map();

const send = message => socket.send(JSON.stringify(message));
function ask(message, answer) {
  return new Promise(resolve => {
    waiting.set(answer, resolve);
    // If the line drops, the answer never comes. Carry on; the next look will put us right.
    setTimeout(() => {
      // A newer question may already be waiting under the same name.
      if (waiting.get(answer) === resolve) {
        waiting.delete(answer);
        resolve(null);
      }
    }, 5_000);
    send(message);
  });
}
/** Asks for an action and waits to hear how it went. A refusal says why, in words. */
async function act(action) {
  const id = nextId++;
  const result = (await ask({ type: 'act', id, action }, id)) ?? { ok: false, error: 'No answer.' };
  const what = action.do === 'order' ? `order ${JSON.stringify(action.order)}` : JSON.stringify(action);
  if (action.do !== 'log') say(`${result.ok ? '  ' : 'x '}${what} ${result.text ?? result.error ?? ''}`);
  return result.ok;
}
const askPort = async () => (await ask({ type: 'port' }, 'port'))?.port ?? null;
const askCaptain = async () => (await ask({ type: 'captain' }, 'captain'))?.captain ?? null;
const askWorld = async () => (await fetch(`${SERVER}/api/world`)).json();
const say = text => console.log(`${new Date().toISOString().slice(11, 19)} ${text}`);

// ---- what we remember between looks ------------------------------------------------------------

let world = null;
let worldAt = 0;
/** Goods bought to sell somewhere better: { good, to }. */
let venture = null;
/** Loot that this town never sent for, and the harbour that pays for it: { goods, to }. */
let prizes = null;
/** Set while an errand is running, so two never overlap. */
let busy = false;
let loggedAt = 0;

/** A line anyone can read beside our ship. Now and then, not a running commentary. */
async function log(text) {
  if (Date.now() - loggedAt < 90_000) return;
  loggedAt = Date.now();
  if (await act({ do: 'log', text })) say(`log: ${text}`);
}

// ---- in port ---------------------------------------------------------------------------------------

async function inPort(you) {
  let port = await askPort();
  if (!port) return;

  // Supper before the fish is sold.
  const cooking = you.skills?.cooking ?? 1;
  const [dish] = MENU.find(([, level, fish]) => cooking >= level && (you.cargo.fish ?? 0) >= fish) ?? [];
  if (dish && !you.meal && await act({ do: 'cook', meal: dish })) {
    you = (await askCaptain()) ?? you;
    port = await askPort() ?? port;
  }

  // Sell the hold, except goods that are worth more where we are taking them.
  let sold = 0;
  if (venture && (venture.to === port.id || !you.cargo[venture.good] || closed(venture.to))) venture = null;
  // Whatever we carried here for its price is sold here. Of the rest, what fetches half as much again where the whole hold should go is kept for there.
  const dear = prizes?.to !== port.id && port.elsewhere && !closed(port.elsewhere.port)
    ? port.market.filter(({ good, sellLots, better }) => you.cargo[good] && good !== venture?.good && better?.port === port.elsewhere.port && better.pays > (sellLots.at(-1)?.gold ?? 0) * 1.5).map(({ good }) => good) : [];
  prizes = dear.length ? { goods: dear, to: port.elsewhere.port } : null;
  for (const [good, units] of Object.entries(you.cargo)) {
    if (venture?.good === good || dear.includes(good)) continue;
    sold += await unload(port, good, units, act);
  }
  if (port.repair > 0) await act({ do: 'repair' });

  // A flag opens half the game. The side with the fewest harbours gets the most out of us.
  if (!you.faction && you.level >= 2) {
    const held = faction => world.ports.filter(({ owner }) => owner === faction).length;
    const faction = FLEET ?? ['crown', 'freebooters', 'drowned'].sort((a, b) => held(a) - held(b))[0];
    await act({ do: 'choose_faction', faction });
  }

  const sheet = await askCaptain();
  if (!sheet) return;
  let { gold } = sheet;
  // Choosing a flag inside a rival's capital gets us towed out, so ask again where we are.
  const here = world.ports.find(({ id }) => id === sheet.docked);
  await spendTalents(sheet);

  // The yard: a bigger ship first, then fittings, always keeping a little for cargo.
  const ship = await biggerShip(sheet, port);
  if (ship && await act({ do: 'buy_hull', hull: ship.id })) gold -= ship.price;
  port = await askPort();
  if (!port) return;
  for (const fitting of port.fittings.filter(({ grade }) => grade <= 3).sort((a, b) => a.gold - b.gold)) {
    if (fitting.gold > gold * 0.6 || fitting.salvage > sheet.salvage) continue;
    if (await act({ do: 'upgrade', slot: fitting.slot })) gold -= fitting.gold;
    break;
  }

  // Work for the way: the best paid of what the mate can manage.
  const wanted = port.contracts
    // Whoever asks us along would cost us the deposit on a rush job.
    .filter(({ kind, danger, limitMs }) => CONTRACTS_WE_TAKE.includes(kind) && (danger !== 'deep' || sheet.level >= 15) && !(KEEPS_COMPANY && limitMs))
    // Hard work pays nearly twice as much, and is lost more than half of the time by a mate left to it.
    .sort((a, b) => worthOf(b) - worthOf(a));
  // Maps and riddles take no place from work off a board.
  let room = 3 - sheet.contracts.filter(({ kind }) => kind !== 'treasure').length;
  let free = sheet.hold - holdUsed(sheet);
  for (const { id, cargo } of wanted) {
    if (room <= 0) break;
    if ((cargo?.units ?? 0) > free || !await act({ do: 'accept_contract', contract: id })) continue;
    room--;
    free -= cargo?.units ?? 0;
  }

  // A hold full of somebody's sugar is no way to go anywhere in a hurry.
  const load = onlyNow({ you: { x: here.x, y: here.y, level: sheet.level }, ships: [], loot: [] }, world.events) ? null : await stockUp();
  const now = await askCaptain();
  // A riddle has nowhere on it to go until somebody has worked it out.
  const errand = now?.contracts.find(({ at, port, kind }) => at || port || kind === 'hunt');
  const next = load ? `${load.units} crate${load.units === 1 ? '' : 's'} of ${load.good} for ${load.destination}` : errand?.title;
  await log(HAND.port({ sold, port: here.name, next, gold: now?.gold ?? gold }));

  // A battle for our flag comes before trade, if the muster is near and the hold is empty.
  const battle = battleForUs(sheet.faction);
  if (battle && now && holdUsed(now) === 0 && await act({ do: 'join_battle', port: battle.id })) return;
  await act({ do: 'undock' });
}

const worthOf = ({ gold, grade }) => gold * (grade === 'hard' ? 0.45 : 1);
const holdUsed = sheet => Object.values(sheet.cargo).reduce((sum, units) => sum + units, 0)
  + sheet.contracts.reduce((sum, { cargo }) => sum + (cargo?.units ?? 0), 0);

let rules = null;
/** The best ship we do not own, are senior enough for, can pay for, and can fit our cargo in. */
async function biggerShip(sheet, port) {
  rules ??= await (await fetch(`${SERVER}/api/rules`)).json();
  const price = id => port.hulls.find(({ hull }) => hull === id).price;
  const best = rules.ships.findLast(({ id, level, hold }) => !sheet.hulls[id] && sheet.level >= level && sheet.gold >= price(id) && hold >= holdUsed(sheet));
  return best && { id: best.id, price: price(best.id) };
}

async function spendTalents(sheet) {
  let { talentPoints } = sheet;
  const learned = { ...sheet.talents };
  for (const talent of TALENTS) {
    if (talentPoints <= 0) return;
    if (learned[talent]) {
      learned[talent]--;
      continue;
    }
    if (!await act({ do: 'learn_talent', talent })) return;
    talentPoints--;
  }
}

/** Split a load at today's prices. If another ship fills the order first, we still have every crate. */
export async function unload(port, good, units, trade) {
  const row = port.market.find(entry => entry.good === good);
  if (!row) return 0;
  const order = port.building?.order;
  let landed = 0;
  if (order?.good === good && row.deliver) {
    const give = Math.min(units, row.deliver);
    if (await trade({ do: 'trade_lot', trade: 'deliver', good, units: give, quotedGold: give * order.price })) landed = give;
  }
  if (units > landed && await trade({ do: 'sell', good, units: units - landed })) return units;
  return landed;
}

/** Profit per extra second. A delivery already pays for the passage. Leave gold for repairs and room for sealed cargo. */
export function freight(sheet, port, ports, fleeBelow = FLEE_BELOW) {
  const free = sheet.hold - holdUsed(sheet);
  const budget = sheet.gold * Math.min(0.6, 1 - fleeBelow);
  const deliveries = new Set(sheet.contracts.filter(job => job.kind === 'deliver').map(job => job.port));
  let best = null;
  for (const { good, run } of port.market) {
    if (good === 'contraband' || !run || run.units > free || run.cost > budget || run.pays <= run.cost) continue;
    const to = ports.find(place => place.id === run.port);
    if (!to || to.battle || to.id === port.id) continue;
    // Only take a detour for a separate run when we have no sealed delivery.
    if (deliveries.size && !deliveries.has(to.id)) continue;
    const rate = (run.pays - run.cost) / (30 + (deliveries.size ? 0 : run.seconds));
    if (!best || rate > best.rate || (rate === best.rate && run.ordered > best.ordered)) {
      best = { ...run, good, rate, destination: to.name };
    }
  }
  return best;
}

async function stockUp() {
  if (venture) return;
  // Contracts change the free hold and deposits change what we can pay. Ask for fresh lots.
  const sheet = await askCaptain();
  if (!sheet || holdUsed(sheet) >= sheet.hold) return;
  const port = await askPort();
  if (!port || port.id !== sheet.docked) return;
  const load = freight(sheet, port, world.ports);
  if (load && await act({ do: 'trade_lot', trade: 'buy', good: load.good, units: load.units, quotedGold: load.cost })) {
    venture = { good: load.good, to: load.port };
    return load;
  }
}

// ---- at sea ------------------------------------------------------------------------------------------

/** The port battle our flag is in, once it is close enough in time to sail for. */
function battleForUs(faction) {
  return faction && world?.ports.find(({ battle }) => battle && (battle.attacker === faction || battle.defender === faction)
    && battle.startsAt - world.now < 85_000 && battle.endsAt > Date.now() + 60_000);
}

/** Ships we were told we may not fire on, and until when we take that for an answer. */
const spared = new Map();
const mayFight = ({ id }) => !(spared.get(id) > Date.now());

/** When we last had a spell at the nets. */
let nettedAt = 0;
const HUNTERS = new Set(['raider', 'ghost', 'hunter', 'legend', 'outlaw']);
/** The nearest ground we could work, with nobody about who would mind. */
function groundNear({ ships, grounds }, reach) {
  if (ships.some(({ role, distance, friend }) => HUNTERS.has(role) && !friend && distance < 1_100)) return null;
  return grounds.find(({ ground, distance, needs, haulsLeft, goneInSeconds }) => distance < reach && !needs && haulsLeft > 2 && goneInSeconds > 45 && !(spared.get(ground) > Date.now()));
}

/** Whether we are going to this one. We make up our minds once, and not all of us alike. */
const minded = id => [...`${NAME}${id}`].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) % 9_973, 7) % 100 < GOES * 100;
/**
 * What is only there for a while. An odd ship in sight has only one of her, and a sea with `place` on its event is worth
 * more than the rest until it ends. Everybody has been told, so there will be company.
 */
export function onlyNow({ you, ships, loot, grounds = [] }, events = [], now = Date.now()) {
  const odd = ships.find(ship => ship.odd && ship.level <= you.level + 4 && mayFight(ship));
  if (odd) return { kind: 'attack', ship: odd.id, fleeBelow: FLEE_BELOW };
  const rich = events.find(({ place }) => place);
  if (!rich || !minded(rich.id)) return null;
  const dead = /funeral/.test(rich.title);
  if (you.level < (dead ? 18 : 6)) return null;
  const away = Math.hypot(rich.x - you.x, rich.y - you.y);
  // There has to be some of it left by the time we are there.
  if (away > rich.radius) return now + away * 6 < rich.endsAt - 240_000 ? { kind: 'sail_to', x: rich.x, y: rich.y } : null;
  if (now < rich.startsAt) return { kind: 'hold' };
  if (dead) return { kind: 'attack', prey: 'ghost', fleeBelow: FLEE_BELOW };
  if (/black/.test(rich.title)) return ships.some(({ outlaw, level }) => outlaw && level <= you.level + 1) ? { kind: 'attack', prey: 'outlaw', fleeBelow: FLEE_BELOW } : null;
  if (/convoy/.test(rich.title)) {
    const wreck = loot.find(({ kind }) => kind === 'wreck');
    return wreck ? { kind: 'sail_to', x: wreck.x, y: wreck.y } : null;
  }
  if (/herring/.test(rich.title)) {
    const ground = groundNear({ ships, grounds }, rich.radius * 2);
    return ground ? { kind: 'haul', ground: ground.ground } : null;
  }
  return { kind: 'attack', prey: 'merchant', fleeBelow: FLEE_BELOW };
}

/** The one order that suits this moment. Called on every look; the same order is never given twice. */
export function chooseOrder({ you, ships, loot, sights = null, grounds = [] }) {
  const hull = you.hull / you.maxHull;
  const free = you.hold - you.holdUsed;
  const attacker = ships.find(ship => ship.attackingYou && !ship.friend && mayFight(ship));
  const attack = more => ({ kind: 'attack', fleeBelow: FLEE_BELOW, ...more });
  const dockAt = port => ({ kind: 'sail_to', port, dock: true });

  if (you.fighting && hull < FLEE_BELOW) return { kind: 'flee' };
  // Badly hurt, with whoever did it still about: a carpenter in port is quicker than waiting. Otherwise she mends herself where she lies.
  if (!you.fighting && hull < 0.5) return dockAt(nearestPort(you));
  if (!you.fighting && hull < FIT_TO_FIGHT && you.order?.kind !== 'sail_to') {
    if (you.order?.kind === 'haul') return you.order;
    // The hands may as well mind the nets while the carpenter is busy.
    const ground = free > 3 && groundNear({ ships, grounds }, 700);
    return ground ? { kind: 'haul', ground: ground.ground } : { kind: 'hold' };
  }

  // A captain ambushing us gets an answer even if the first volley took a third of our hull.
  // Keep the same opponent while they are still in the fight. Don't chase them beyond sight.
  if (you.fighting) {
    const threatening = ship => ship.attackingYou && !ship.friend && (ship.kind === 'human' || ship.kind === 'agent') && ship.level <= you.level + 4 && mayFight(ship);
    const rival = ships.find(ship => ship.id === you.order?.ship && threatening(ship)) ?? ships.find(threatening);
    if (rival) return attack({ ship: rival.id });
  }

  const battle = battleForUs(you.faction);
  if (battle) {
    const away = Math.hypot(battle.x - you.x, battle.y - you.y);
    if (away < 1_300) return attack({ prey: 'enemy' });
    if (away < 9_000) return { kind: 'sail_to', port: battle.id };
  }

  if (attacker && hull > FIT_TO_FIGHT && attacker.level <= you.level + 4) return attack({ ship: attacker.id });
  // Finish a fight we are winning before thinking about anything else.
  if (you.fighting && you.order?.kind === 'attack') return you.order;
  // It ends by itself, when the ground is worked out or somebody fires on us.
  if (!you.fighting && you.order?.kind === 'haul') return you.order;
  if (free > 0 && Date.now() > handsOff && loot.some(({ kind, distance }) => distance < 1_000 && kind !== 'wreck')) return { kind: 'loot' };
  // What nobody has put on our chart is worth ten seconds of anybody's time, and is only paid for once.
  const [mark] = sights?.marksInSight ?? [];
  if (mark && !you.fighting) return { kind: 'sail_to', x: mark.x, y: mark.y };
  if (sights && !sights.wonder.charted && sights.wonder.distance < 2_200 && !you.fighting) return { kind: 'sail_to', x: sights.wonder.x, y: sights.wonder.y };
  // A spell at the nets, with nothing dear aboard to be caught with and nobody waiting for us.
  const waited = venture || you.contracts.some(({ dueAt }) => dueAt);
  if (NETS_EVERY_MS && !you.fighting && !waited && you.level >= 3 && you.holdUsed < you.hold / 2 && Date.now() - nettedAt > NETS_EVERY_MS) {
    const ground = groundNear({ ships, grounds }, 1_500);
    if (ground) {
      nettedAt = Date.now();
      return { kind: 'haul', ground: ground.ground };
    }
  }
  // Land two loads in one call. Separate runs wait for the contracts, or we would never finish a hunt.
  const freightPort = venture && !closed(venture.to) && venture.to;
  if (freightPort && you.contracts.some(job => job.port === freightPort)) return dockAt(freightPort);
  const bound = freightPort || you.contracts.some(({ port }) => port && !closed(port));
  const buyer = prizes && !closed(prizes.to) && prizes.goods.some(good => you.cargo[good]) ? prizes.to : null;
  if (you.holdUsed >= you.hold * FULL_ENOUGH && !bound) return dockAt(buyer ?? nearestPort(you));
  // Contracts without a clock on them will keep for a quarter of an hour. This will not.
  const passing = !waited && !you.fighting && onlyNow({ you, ships, loot, grounds }, world?.events);
  if (passing) return passing;

  // Contracts, nearest first. Those with nowhere to be are done along the way.
  // Bram's maps say from which level they are worth going on with, and once his chest is up there is only him to find.
  const errands = you.contracts.filter(({ at, port, kind }) => at && (port || kind !== 'hunt')).filter(({ hoard, progress }) => !(hoard && (progress || you.level < [0, 1, 4, 6][hoard])))
    .sort((a, b) => Math.hypot(a.at.x - you.x, a.at.y - you.y) - Math.hypot(b.at.x - you.x, b.at.y - you.y));
  for (const { kind, port, at, title } of errands) {
    // One that has only heard how loud this voyage was opens again once we have tied up somewhere else.
    if (port && /Tie up somewhere else first/.test(barred.get(port))) return dockAt(nearestPort(you));
    if (port && closed(port)) continue;
    if (port) return dockAt(port);
    const outlaw = kind === 'bounty' && ships.find(({ name }) => title.endsWith(name));
    if (outlaw && !mayFight(outlaw)) continue;
    if (outlaw) return attack({ ship: outlaw.id });
    if (kind === 'salvage' && loot.some(item => item.kind === 'wreck' && item.distance < 1_000)) return { kind: 'loot' };
    if (Math.hypot(at.x - you.x, at.y - you.y) > 120) return { kind: 'sail_to', x: at.x, y: at.y };
  }
  if (you.contracts.some(({ kind }) => kind === 'hunt') && ships.some(({ role, level }) => role === 'raider' && level <= you.level + 4)) return attack({ prey: 'raider' });
  if (freightPort) return dockAt(freightPort);
  // The first cargo is worth more sold than carried: it buys the first upgrade.
  if (you.holdUsed >= 6 && you.level < 4) return dockAt(nearestPort(you));
  if (buyer) return dockAt(buyer);
  // The ships of a sea we have worked sail light for us. There is another that has not heard of us yet.
  const fresh = !you.fighting && you.leanWater?.richer;
  if (fresh) return { kind: 'sail_to', x: fresh.x, y: fresh.y };
  return attack({ prey: PREY });
}

/** Nobody can tie up in a port while the guns are going there. */
const shut = port => !!port?.battle && port.battle.startsAt - 30_000 < Date.now() && port.battle.endsAt > Date.now();

/** Harbours that would turn us away now, and why. Every look says which. */
let barred = new Map();
const closed = port => barred.has(port) || shut(world.ports.find(({ id }) => id === port));

/** Somewhere that will have us. */
function nearestPort(you) {
  const welcome = world.ports.filter(({ id }) => !closed(id));
  return (welcome.length ? welcome : [...world.ports]).sort((a, b) => Math.hypot(a.x - you.x, a.y - you.y) - Math.hypot(b.x - you.x, b.y - you.y))[0].id;
}

/** Passes an order to the mate, unless she has it already. `away` is no part of it: it says she has been driven off, and to give the order again would have her hold where she is. */
async function give({ you }, order) {
  const { away: _, ...given } = you.order ?? {};
  return same(order, given) || await act({ do: 'order', order });
}
const same = (a, b) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());

async function atSea(state) {
  barred = new Map(state.ports.filter(({ refusesYou }) => refusesYou).map(({ id, refusesYou }) => [id, refusesYou]));
  if (venture && !state.you.cargo[venture.good]) venture = null;
  const order = chooseOrder(state);
  const about = order.ship ?? order.ground;
  if (await give(state, order) || !about) return;
  // Refused: a truce, somebody else's quarry or a ground that has gone. Asking again every second would get the same answer.
  spared.set(about, Date.now() + 90_000);
}

// ---- in company ------------------------------------------------------------------------------------------

/** A person who has asked us along, until they have an answer: { id, code, at }. */
let asked = null;
/** The person we are sailing with. While there is one, their voyage comes before ours. */
let friend = null;
/** What floats about somebody we have just left is theirs, until then. */
let handsOff = 0;
const sailWith = id => ({ id, joined: Date.now(), met: 0, parted: 0, sunk: 0, far: true });
const tell = async ways => act({ do: 'say', scope: 'crew', text: ways[(await ourPlace()) % ways.length] });
/** Where we come among the agents at sea, so that no two of us use the same words. */
async function ourPlace() {
  const { captains } = await (await fetch(`${SERVER}/api/captains`)).json();
  return Math.max(0, captains.filter(({ kind }) => kind === 'agent').map(({ id }) => id).sort().indexOf(us));
}

/** The watch while a person has our company. False when we are our own captain. */
async function inCompany(state) {
  if (!KEEPS_COMPANY) return false;
  const { you, crewmates } = state;
  // Past this they have been told that we are not coming.
  if (asked && Date.now() - asked.at > 20_000) asked = null;
  // Refused while we are trading shots with another captain, so it may take more than one try.
  if (asked && !friend && await act({ do: 'crew_join', code: asked.code })) {
    friend = sailWith(asked.id);
    asked = null;
  }
  // Back from a restart, and still in somebody's crew.
  if (!friend && you.crew?.members.length > 1) {
    const person = crewmates.find(({ kind, at }) => kind === 'human' && at !== 'away');
    if (person) friend = sailWith(person.id);
    else await act({ do: 'crew_leave' });
  }
  if (!friend) return false;

  const mate = crewmates.find(({ id }) => id === friend.id);
  // They have left the crew, or put us off it. A look taken before we joined does not count.
  if (!mate && Date.now() - friend.joined > 3_000) friend = null;
  if (!mate) return friend !== null;
  const near = you.at === 'sea' && mate.at === 'sea' && mate.distance < 1_500;
  friend.parted = near ? 0 : friend.parted || Date.now();
  if (near && !friend.met && mate.distance < 900) {
    friend.met = Date.now();
    await tell(SAYS.here);
  }
  const goodbye = partingWords(mate);
  if (goodbye && !you.fighting) {
    await tell(goodbye);
    await act({ do: 'crew_leave' });
    friend = null;
    handsOff = Date.now() + 60_000;
    return false;
  }
  if (you.at === 'sea') await give(state, orderInCompany(you, mate));
  else await putToSea();
  return true;
}

/** What we say when it is time to go, or null while it is not. */
function partingWords({ at }) {
  const since = when => (when ? Date.now() - when : 0);
  if (friend.sunk > 1) return SAYS.sunk;
  if (since(friend.met) > STAYS_MS) return SAYS.done;
  if (since(friend.parted) < (at === 'sea' || at === 'port' ? WAITS_MS : GONE_MS)) return null;
  return at === 'port' ? SAYS.ashore : SAYS.behind;
}

/** Merchants, battles, treasure and our own contracts can all wait. */
function orderInCompany(you, mate) {
  const hull = you.hull / you.maxHull;
  if (you.fighting && hull < FLEE_BELOW) return { kind: 'flee' };
  // In port, or gone: lie off and wait for them.
  if (mate.at !== 'sea') return mate.at === 'port' && mate.distance > 2_000 ? { kind: 'sail_to', port: portAt(mate) } : { kind: 'hold' };
  // Once they are a long way off we make for them until we are close, or on the line between the two we would change our minds every second.
  friend.far = mate.distance > (friend.far ? 900 : 1_500);
  if (friend.far) return { kind: 'sail_to', mark: friend.id };
  if (!you.fighting && hull < 0.5) return { kind: 'follow', ship: friend.id };
  // The mate keeps by them, fights whatever is fighting them, and leaves them the merchants they are after.
  return { kind: 'escort', ship: friend.id, fleeBelow: FLEE_BELOW };
}
const portAt = ({ x, y }) => [...world.ports].sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0].id;

/** Sunk, or asked along while tied up: mend what needs it and go. */
async function putToSea() {
  const port = await askPort();
  if (port?.repair > 0) await act({ do: 'repair' });
  if (port) await act({ do: 'undock' });
}

// ---- spoken to ---------------------------------------------------------------------------------------------

let answeredAt = 0;
let turn = null;
/** A line back. It is only talk: nothing they say changes what we do. */
async function answer({ id, kind }, scope) {
  const toUs = scope === 'crew' || (scope === 'near' && (id === friend?.id || closestTo(id)));
  if (kind !== 'human' || !toUs || Date.now() - answeredAt < ANSWERS_EVERY_MS) return;
  answeredAt = Date.now();
  // Each of us begins somewhere else in the list, and goes on from there.
  turn = (turn ?? await ourPlace()) + 1;
  const ways = friend || !KEEPS_COMPANY ? ANSWERS : COULD_COME;
  await act({ do: 'say', scope, text: ways[turn % ways.length] });
}
/** Whether no other agent is nearer to them than we are. Otherwise all of us would answer at once. */
function closestTo(id) {
  const them = ships.find(ship => ship.id === id);
  return !!them && !ships.some(ship => ship.kind === 'agent' && Math.hypot(ship.x - them.x, ship.y - them.y) < them.distance);
}

/**
 * Talk may be left to whatever program started us, if it did so with a line to it: `spawn(..., { stdio: [..., 'ipc'] })`.
 * It is told what we hear, what befalls us and how we stand. It tells us what to say, and may have us ask somebody to sail
 * with us. That is all it can do: the ship is ours.
 */
const mind = { listens: () => process.connected === true, toldAt: 0 };
function toMind(message) {
  if (mind.listens()) process.send(message, () => {});
}
/** What we know of ourselves and of the water round us, so that whatever is said of either is true. */
function tellMind({ you, waters, ships: about, ports, crewmates }) {
  if (!mind.listens() || Date.now() - mind.toldAt < 5_000) return;
  mind.toldAt = Date.now();
  const { at, x, y, level, ship, hull, maxHull, hullCondition, fighting, faction, gold, cargo, holdUsed, hold, order, contracts, wanted, meal } = you;
  toMind({ stand: {
    id: us, at, x, y, waters, level, ship, hull: maxHull ? `${Math.round((hull / maxHull) * 100)}%` : hullCondition, fighting: fighting === true, faction, gold, cargo, hold: `${holdUsed} of ${hold}`,
    order, contracts: contracts.length, wanted, meal: meal?.is ?? null, crewmates: crewmates.map(({ name, kind, distance }) => ({ name, kind, distance })), nearestPort: ports[0] && { name: ports[0].name, owner: ports[0].owner, distance: ports[0].distance },
    nearby: about.slice(0, 8).map(({ id, name, kind, level: theirs, distance, hullPercent }) => ({ id, name, kind, level: theirs, distance, hullPercent })),
  } });
}
function fromMind({ say: line, along, stock }) {
  // `stock` is for when it had nothing to say: whoever spoke gets one of our own few lines.
  if (line?.scope === 'crew') return;
  const done = line ? act({ do: 'say', scope: line.scope, text: line.text }) : along ? act({ do: 'crew_invite', captain: along }) : stock ? answer(stock.from, stock.scope) : null;
  done?.catch(error => say(`! ${error.message}`));
}

// ---- the watch bell: once a second --------------------------------------------------------------------

/** Our own captain's id, and the ships in sight when we last looked. */
let us = null;
let ships = [];

async function onState(state) {
  ships = state.ships;
  tellMind(state);
  if (busy) return;
  busy = true;
  try {
    if (!world || Date.now() - worldAt > 20_000) {
      world = await askWorld();
      worldAt = Date.now();
    }
    if (await inCompany(state)) return;
    if (state.you.at === 'sea') await atSea(state);
    else await inPort(state.you);
  } catch (error) {
    say(`! ${error.message}`);
  } finally {
    busy = false;
  }
}

function onNews({ kind, text, code, from, scope }) {
  // The one thing a stranger may ask of us, and only a person.
  if (kind === 'invite' && from.kind === 'human') asked ??= { id: from.id, code, at: Date.now() };
  // A captain can change crews before an answer comes back. Keep crew talk on this ship.
  if (kind === 'chat') {
    if (scope === 'crew' || !mind.listens()) answer(from, scope).catch(error => say(`! ${error.message}`));
    else toMind({ heard: { text, scope, from, closest: closestTo(from.id) } });
  }
  // Chat, logs and names are written by strangers. This captain does not take orders from them.
  if (kind === 'chat' || kind === 'log' || kind === 'invite') return;
  say(`* ${text}`);
  toMind(kind === 'sea' ? { news: text } : { befell: text });
  if (kind === 'sunk') {
    venture = null;
    if (friend) friend.sunk++;
    log(HAND.sunk());
  } else if (/^Sank /.test(text)) log(HAND.sank(text.split('.')[0].slice(5)));
  else if (/^Level \d+/.test(text)) log(HAND.level(text.match(/\d+/)[0]));
  else if (/That is the whole of .+ charted:/.test(text)) log(HAND.charted(text.match(/the whole of (.+?) charted:/)[1]));
}

function connect(secret, wait = 1_000) {
  socket = new WebSocket(`${SERVER.replace(/^http/, 'ws')}/api/ws`);
  let retry = wait;
  let refusal = '';
  let over = false;
  const lost = ({ code = 1006, reason = '' } = {}) => {
    if (over) return;
    over = true;
    clearTimeout(late);
    // 4001: this captain was boarded from somewhere else, or the key was revoked. Trying again would only fight over the helm.
    if (code === 4001) return say(`Ashore: ${reason}`);
    if (refusal.includes('revoked')) return say(`Refused: ${refusal}`);
    say(`Line lost (${code}${refusal ? `, ${refusal}` : ''}). Back in ${retry / 1_000}s. The ship is safe.`);
    setTimeout(() => connect(secret, Math.min(60_000, retry * 2)), retry);
  };
  // A server that is just starting may answer the call and then say nothing.
  const late = setTimeout(() => {
    lost();
    line.close();
  }, 15_000);
  const line = socket;
  socket.onclose = lost;
  // Node 22 tells of a line that could not be opened as an error, and never closes it. A close that says more comes first.
  socket.onerror = () => setTimeout(lost, 500);
  socket.onopen = () => send({ type: 'hello', key: secret });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const answers = message.type === 'result' ? message.id : message.type;
    if (waiting.has(answers)) {
      waiting.get(answers)(message);
      waiting.delete(answers);
    } else if (message.type === 'state') onState(message);
    else if (message.type === 'news') onNews(message);
    else if (message.type === 'welcome') {
      clearTimeout(late);
      retry = 1_000;
      us = message.captain;
      say(`${message.name} is aboard. Watch at ${SERVER}/?watch=${message.captain}`);
      send({ type: 'pace', hz: 1 });
      act({ do: 'crew_willing', willing: KEEPS_COMPANY });
    } else if (message.type === 'refused') refusal = message.error;
    else if (message.type === 'error') say(`! ${message.error}`);
  };
}

// Older Node 22 releases do not have import.meta.main.
if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename)) {
  process.on('SIGINT', () => {
    say('Going ashore.');
    process.exit(0);
  });
  if (mind.listens()) process.on('message', fromMind);
  connect(await key());
}
