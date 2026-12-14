/**
 * Centralized in-memory runtime state for the bot.
 * Pure state container (no external side effects on import).
 */

export const globalNokos = {
  cachedServices: [],
  cachedCountries: {},
  lastServicePhoto: {},
  activeOrders: {},
};

export const activeTransactions = {};

export const userState = {};

export const liveChatState = {};

export const ownerReplyState = {};

export const checkoutDraft = {};

export const premiumUsers = new Set();

export const userLimits = new Map();

export const runtimeFlags = {
  botStartTime: Date.now(),
  lastChannelFailNotice: 0,
  botEggChecked: false,
  strukBcRunning: false,
};

export function getBotStartTime() {
  return runtimeFlags.botStartTime;
}

export function getUptimeMs() {
  return Math.max(0, Date.now() - runtimeFlags.botStartTime);
}

export function getRuntimeFlags() {
  return runtimeFlags;
}
