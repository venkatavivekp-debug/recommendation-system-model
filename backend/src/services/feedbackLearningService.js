const { randomUUID } = require('crypto');
const recommendationInteractionModel = require('../models/recommendationInteractionModel');
const userContentInteractionModel = require('../models/userContentInteractionModel');
const domainRegistryService = require('./domainRegistryService');
const rewardModelService = require('./rewardModelService');
const dataStore = require('../models/dataStore');
const database = require('../config/database');
const AppError = require('../utils/appError');
const {
  feedbackUtility,
  normalizeFeedbackAction,
} = require('../utils/feedbackSignals');

function toNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeText(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeDomain(value) {
  return domainRegistryService.aliasToDomainId(value || 'food');
}

function normalizeAction(value) {
  return normalizeFeedbackAction(value);
}

function clamp01(value) {
  return Math.max(0, Math.min(1, toNumber(value, 0)));
}

function actionUtility(actionValue) {
  return feedbackUtility(actionValue);
}

function addAffinity(map, key, value) {
  const normalizedKey = normalizeText(key);
  if (!normalizedKey || !Number.isFinite(value) || value === 0) {
    return;
  }
  map.set(normalizedKey, toNumber(map.get(normalizedKey), 0) + value);
}

function normalizeAffinityMap(map, limit = 12) {
  return [...map.entries()]
    .map(([key, weight]) => ({
      key,
      weight: Number(Math.max(-1, Math.min(1, weight)).toFixed(4)),
    }))
    .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight))
    .slice(0, limit);
}

function buildPreferenceAffinities(rows = []) {
  const items = new Map();
  const cuisines = new Map();
  const tags = new Map();
  const ingredients = new Map();
  const sources = new Map();

  (Array.isArray(rows) ? rows : []).slice(0, 500).forEach((row, index) => {
    const utility = actionUtility(row?.action || row?.eventType);
    if (utility === 0) {
      return;
    }

    const recency = Math.max(0.35, 1 - index / 520);
    const weight = utility * recency;
    const context = row?.context || row?.metadata || {};
    const features = row?.features || {};

    addAffinity(items, row?.itemId || row?.candidateId || row?.itemName || row?.title, weight);
    addAffinity(items, row?.itemName || row?.title, weight * 0.7);
    addAffinity(cuisines, context.cuisine || context.cuisineType || row?.cuisineType, weight * 0.55);
    addAffinity(sources, context.sourceType || row?.sourceType, weight * 0.45);

    const tagList = [
      ...(Array.isArray(context.tags) ? context.tags : []),
      ...(Array.isArray(features.tags) ? features.tags : []),
    ];
    tagList.forEach((tag) => addAffinity(tags, tag, weight * 0.35));
    (Array.isArray(context.ingredients) ? context.ingredients : []).forEach((ingredient) => {
      addAffinity(ingredients, ingredient, weight * 0.35);
    });
  });

  return {
    items: normalizeAffinityMap(items),
    cuisines: normalizeAffinityMap(cuisines),
    tags: normalizeAffinityMap(tags),
    ingredients: normalizeAffinityMap(ingredients),
    sources: normalizeAffinityMap(sources),
  };
}

function buildItemPreferences(rows) {
  const items = Object.create(null);
  for (const row of rows) {
    const id = String(row.candidateId || row.itemId || '').trim();
    const action = normalizeAction(row.action || row.eventType);
    if (!id || !actionUtility(action)) continue;
    const item = items[id] ||= { weight: 0, negatives: 0 };
    if (!item.lastAction && action !== 'ignored') {
      item.lastAction = action;
      item.lastActionAt = row.createdAt;
    }
    item.weight += actionUtility(action);
    if (action === 'not_interested') item.negatives += 1;
  }
  for (const item of Object.values(items)) {
    item.weight = Math.max(-1, Math.min(1, item.weight));
    // An explicit rejection wins over older likes; a later positive action lifts suppression.
    if (item.lastAction === 'not_interested') item.weight = -Math.min(1, 0.8 + 0.1 * (item.negatives - 1));
    item.suppressed = item.lastAction === 'not_interested' &&
      Date.now() - Date.parse(item.lastActionAt) < Math.min(30, item.negatives * 7) * 86400000;
  }
  return items;
}

function itemFeedback(candidate, profile = {}) {
  const ids = [candidate.placeId, candidate.id, ...(candidate.legacyIds || candidate.metadata?.legacyIds || [])].filter(Boolean);
  return ids.map((id) => profile.itemPreferences?.[String(id).trim()]).filter(Boolean)
    .sort((a, b) => Date.parse(b.lastActionAt) - Date.parse(a.lastActionAt))[0] || { weight: 0, suppressed: false };
}


function contextMatches(row, contextType) {
  if (!contextType) {
    return true;
  }
  const normalizedContext = normalizeText(contextType);
  const rowContext = normalizeText(
    row?.contextType || row?.metadata?.contextType || row?.context?.contextType || row?.context?.mode || row?.intent
  );
  return !rowContext || rowContext === normalizedContext;
}

async function listDomainFeedback(userId, options = {}) {
  const domain = normalizeDomain(options.domain);
  const contextType = options.contextType || '';
  const limit = Math.max(20, toNumber(options.limit, 800));

  if (!userId) {
    return [];
  }

  if (domain === 'media') {
    const rows = await userContentInteractionModel.listInteractionsByUser(userId, limit);
    return rows.filter((row) => contextMatches(row, contextType));
  }

  const rows = await recommendationInteractionModel.listInteractionsByUser(userId, limit, { feedbackOnly: domain === 'food' });
  return rows
    .filter((row) => normalizeDomain(row?.domain || 'food') === domain)
    .filter((row) => domain === 'food' || contextMatches(row, contextType));
}

async function recordDomainFeedback(userId, payload = {}) {
  // The Mongo adapter has no shared transaction for policy, history, and saves.
  // Reject before mutation rather than acknowledge a partially committed reward.
  if (database.isMongoEnabled()) {
    throw new AppError('Feedback and saves require atomic storage, which this MongoDB adapter does not support.', 503, 'ATOMIC_FEEDBACK_UNAVAILABLE');
  }
  return dataStore.transaction(() => persistDomainFeedback(userId, payload));
}

async function persistDomainFeedback(userId, payload) {
  const domain = normalizeDomain(payload.domain);
  domainRegistryService.ensureDomain(domain);

  const now = new Date().toISOString();
  const action = normalizeAction(payload.action);
  const adaptive = await require('./banditDecisionService').applyFeedback(userId, { ...payload, domain, action });
  const contextType = normalizeText(payload.contextType || payload.intent || 'daily');
  const immediateReward = rewardModelService.immediateRewardFromAction(action);
  const reward = { immediateReward, delayedReward: null, score: immediateReward };

  if (domain === 'media') {
    const record = {
      id: String(adaptive?.feedbackEventId || payload.id || randomUUID()),
      userId,
      contentType: normalizeText(payload.contentType || 'movie') === 'song' ? 'song' : 'movie',
      itemId: String(payload.itemId || '').trim(),
      title: String(payload.title || '').trim() || String(payload.itemName || '').trim(),
      contextType,
      timeOfDay: payload.timeOfDay || null,
      dayOfWeek: payload.dayOfWeek ?? new Date().getDay(),
      selected: action === 'selected',
      action,
      score: toNumber(payload.score, reward.score * 100),
      confidence: toNumber(payload.confidence, reward.score),
      features: payload.features && typeof payload.features === 'object' ? payload.features : {},
      metadata: {
        ...(payload.metadata || {}),
        domain,
        reward,
        adaptive,
      },
      createdAt: now,
    };
    return userContentInteractionModel.createInteraction(record);
  }

  const record = {
    id: String(adaptive?.feedbackEventId || payload.id || randomUUID()),
    recommendationEventId: adaptive?.recommendationEventId || null,
    userId,
    domain,
    eventType: action === 'selected' ? 'chosen' : 'shown',
    action,
    itemName: String(payload.itemName || payload.title || '').trim(),
    candidateId: String(payload.itemId || '').trim(),
    candidateRank: toNumber(payload.rank, payload.candidateRank || 0),
    chosen: action === 'selected' ? 1 : 0,
    score: toNumber(payload.score, reward.score * 100),
    confidence: toNumber(payload.confidence, reward.score),
    features: payload.features && typeof payload.features === 'object' ? payload.features : {},
    context: {
      ...(payload.context || {}),
      contextType,
      mode: payload.mode || contextType,
      domain,
      reward,
      adaptive,
    },
    createdAt: now,
  };

  return recommendationInteractionModel.createInteraction(record);
}

async function buildFeedbackProfile(userId, options = {}) {
  const rows = await listDomainFeedback(userId, options);
  if (!rows.length) {
    const emptyProfile = {
      totalEvents: 0,
      acceptanceRate: 0.5,
      saveRate: 0.2,
      ignoreRate: 0.2,
      repeatSelectionRate: 0.15,
      delayedRewardProxy: null,
    };
    return {
      ...emptyProfile,
      itemPreferences: {},
      preferenceAffinities: {
        items: [],
        cuisines: [],
        tags: [],
        sources: [],
      },
    };
  }

  const shown = rows.filter((row) => normalizeAction(row?.action || row?.eventType) === 'shown');
  const selected = rows.filter((row) =>
    ['selected', 'helpful', 'save'].includes(normalizeAction(row?.action || row?.eventType))
  );
  const saved = rows.filter((row) => normalizeAction(row?.action) === 'save');
  const ignored = rows.filter((row) => normalizeAction(row?.action) === 'not_interested');

  const selectedKeys = new Map();
  selected.forEach((row) => {
    const key = String(row?.itemId || row?.candidateId || row?.itemName || row?.title || '')
      .trim()
      .toLowerCase();
    if (!key) {
      return;
    }
    selectedKeys.set(key, toNumber(selectedKeys.get(key), 0) + 1);
  });
  const repeatSelections = [...selectedKeys.values()].filter((count) => count > 1).length;

  const acceptanceRate =
    shown.length > 0 ? selected.length / Math.max(shown.length, 1) : selected.length / 8;
  const saveRate = selected.length > 0 ? saved.length / Math.max(selected.length, 1) : saved.length / 8;
  const ignoreRate =
    shown.length > 0 ? ignored.length / Math.max(shown.length, 1) : ignored.length / 8;
  const repeatSelectionRate =
    selectedKeys.size > 0 ? repeatSelections / Math.max(selectedKeys.size, 1) : 0.1;

  const profile = {
    totalEvents: rows.length,
    acceptanceRate: Number(Math.max(0, Math.min(1, acceptanceRate)).toFixed(4)),
    saveRate: Number(Math.max(0, Math.min(1, saveRate)).toFixed(4)),
    ignoreRate: Number(Math.max(0, Math.min(1, ignoreRate)).toFixed(4)),
    repeatSelectionRate: Number(Math.max(0, Math.min(1, repeatSelectionRate)).toFixed(4)),
    delayedRewardProxy: null,
  };

  const isFood = normalizeDomain(options.domain) === 'food';
  const itemPreferences = isFood ? buildItemPreferences(rows) : {};
  const legacyRows = rows.filter(row => !row.context?.adaptive && !row.metadata?.adaptive);
  const legacyProfile = {
    itemPreferences: isFood ? buildItemPreferences(legacyRows) : {},
    preferenceAffinities: buildPreferenceAffinities(legacyRows),
  };
  return {
    ...profile,
    itemPreferences,
    legacyProfile,
    preferenceAffinities: {
      ...buildPreferenceAffinities(rows),
      ...(isFood ? { items: Object.entries(itemPreferences).map(([key, item]) => ({ key, weight: item.weight })) } : {}),
    },
  };
}

module.exports = {
  itemFeedback,
  buildItemPreferences,
  normalizeAction,
  listDomainFeedback,
  recordDomainFeedback,
  buildFeedbackProfile,
};
