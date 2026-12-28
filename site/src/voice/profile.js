import { bots, modes } from "./catalog.js";
import { initial, restore } from "./timing.js";
import { readLabels } from "./acoustics.js";

const first = {
  free_conversation: "mira", pitch: "sol", interview: "iris", debate: "sol",
  social_skills: "kit", study: "noa", speech_practice: "ren", language: "noa",
};

// Keep a narrow schema at both storage boundaries. Audio, credentials and briefs never enter it.
export function readProfile(data = {}) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("Invalid learning data");
  const clean = {};
  for (const [mode, item] of Object.entries(data)) {
    if (!Object.hasOwn(modes, mode) || !item?.ratings || typeof item.ratings !== "object")
      throw Error("Unknown profile mode");
    const ratings = {};
    for (const [id, votes] of Object.entries(item.ratings)) {
      if (!Object.hasOwn(bots, id) || !Array.isArray(votes) || votes.length !== 2 ||
          votes.some(n => !Number.isInteger(n) || n < 0 || n > 1000000))
        throw Error("Invalid rating counts");
      ratings[id] = [...votes];
    }
    clean[mode] = { timing: restore(item.timing), ratings };
    if (item.mood !== undefined) clean[mode].mood = readLabels(item.mood);
  }
  return clean;
}

export function clearMood(profile) {
  for (const mode of Object.values(profile)) delete mode.mood;
}

export function suggest(config, profile) {
  const preferred = first[config.mode];
  const ratings = config.learning === "off" ? {} : profile[config.mode]?.ratings ?? {};
  const rank = id => {
    const [yes, no] = ratings[id] ?? [0, 0];
    return (1 + yes) / (2 + yes + no);
  };
  const order = [preferred, ...Object.keys(bots).filter(id => id !== preferred)];
  const bot = order.sort((a,b) => rank(b) - rank(a))[0];
  const [yes, no] = ratings[bot] ?? [0, 0];
  const reason = yes + no ? `You liked ${yes} of ${yes + no} rated turns with ${bots[bot].name} in this mode.`
    : bot !== preferred ? "Another voice to try based on your ratings." : bots[bot].style;
  return { bot, reason };
}

export function rate(config, profile, bot, liked) {
  if (!["session", "device"].includes(config.learning)) throw Error("Learning is off or paused");
  if (!config.bots.includes(bot) || typeof liked !== "boolean") throw Error("Choose a bot in this room and a rating");
  const mode = profile[config.mode] ??= { timing: initial(), ratings: {} };
  const votes = mode.ratings[bot] ??= [0,0];
  const index = liked ? 0 : 1;
  if (votes[index] >= 1000000) throw Error("Rating limit reached");
  votes[index]++;
}
