const crypto = require('crypto');
const recommendationInteractionModel = require('../models/recommendationInteractionModel');
const userContentInteractionModel = require('../models/userContentInteractionModel');
const userService = require('./userService');
const featureService = require('./featureService');

// Lightweight logistic scoring helper used for preference weighting. It is not
// a neural recommender and should not be described as a full research model.

const {
  FEATURE_KEYS,
  CONTENT_FEATURE_KEYS,
  DEFAULT_FEATURE_STATS,
  DEFAULT_CONTENT_FEATURE_STATS,
} = featureService;

const DEFAULT_LOGISTIC_WEIGHTS = [
  -0.4,
  1.2,
  1.0,
  0.9,
  0.7,
  0.65,
  1.15,
  0.22,
  0.18,
  0.76,
  0.72,
  0.95,
  0.66,
  0.74,
];
const DEFAULT_CONTENT_LOGISTIC_WEIGHTS = [-0.32, 1.08, 0.98, 0.88, 1.02, 0.74, 0.78, 0.86];
const DEFAULT_LEARNING_RATE = 0.08;
const DEFAULT_L2_LAMBDA = 0.0018;
const GLOBAL_MODEL_CACHE_TTL_MS = 10 * 60 * 1000;

let globalModelCache = {
  expiresAt: 0,
  model: null,
};

function toNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value, decimals = 4) {
  return Number(Number(value || 0).toFixed(decimals));
}

function sigmoid(value) {
  const x = clamp(toNumber(value, 0), -35, 35);
  return 1 / (1 + Math.exp(-x));
}

function dot(a, b) {
  let total = 0;
  for (let index = 0; index < a.length; index += 1) {
    total += toNumber(a[index], 0) * toNumber(b[index], 0);
  }
  return total;
}

function normalizeText(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeArrayLength(weights) {
  const expected = FEATURE_KEYS.length + 1;
  if (!Array.isArray(weights) || weights.length !== expected) {
    return [...DEFAULT_LOGISTIC_WEIGHTS];
  }
  return weights.map((value, index) => toNumber(value, DEFAULT_LOGISTIC_WEIGHTS[index]));
}

function normalizeContentArrayLength(weights) {
  const expected = CONTENT_FEATURE_KEYS.length + 1;
  if (!Array.isArray(weights) || weights.length !== expected) {
    return [...DEFAULT_CONTENT_LOGISTIC_WEIGHTS];
  }
  return weights.map((value, index) => toNumber(value, DEFAULT_CONTENT_LOGISTIC_WEIGHTS[index]));
}

function cloneFeatureStats(stats = DEFAULT_FEATURE_STATS) {
  return featureService.computeFeatureStats([], stats);
}

function cloneContentFeatureStats(stats = DEFAULT_CONTENT_FEATURE_STATS) {
  return featureService.computeContentFeatureStats([], stats);
}

function getDefaultModel() {
  return {
    version: 'logreg_v2',
    trained: false,
    sampleSize: 0,
    learningRate: DEFAULT_LEARNING_RATE,
    l2Lambda: DEFAULT_L2_LAMBDA,
    weights: [...DEFAULT_LOGISTIC_WEIGHTS],
    globalWeights: [...DEFAULT_LOGISTIC_WEIGHTS],
    featureStats: cloneFeatureStats(DEFAULT_FEATURE_STATS),
    updatedAt: null,
    trainedAt: null,
    weightHistory: [],
    coldStart: true,
  };
}

function getDefaultContentModel() {
  return {
    version: 'content_logreg_v1',
    trained: false,
    sampleSize: 0,
    learningRate: DEFAULT_LEARNING_RATE,
    l2Lambda: DEFAULT_L2_LAMBDA,
    weights: [...DEFAULT_CONTENT_LOGISTIC_WEIGHTS],
    globalWeights: [...DEFAULT_CONTENT_LOGISTIC_WEIGHTS],
    featureStats: cloneContentFeatureStats(DEFAULT_CONTENT_FEATURE_STATS),
    updatedAt: null,
    trainedAt: null,
    coldStart: true,
  };
}

function buildTopFeatureSignals(features, weights, featureStats) {
  const normalized = featureService.normalizeFeatures(features, featureStats);
  const rawTop = FEATURE_KEYS.map((key, index) => ({
    name: key,
    rawContribution: Math.abs(
      round(toNumber(weights[index + 1], 0) * toNumber(normalized[key], 0), 4)
    ),
  }))
    .sort((a, b) => Math.abs(b.rawContribution) - Math.abs(a.rawContribution))
    .slice(0, 3);

  const total = rawTop.reduce((sum, item) => sum + toNumber(item.rawContribution, 0), 0);
  if (total <= 0) {
    return rawTop.map((item) => ({
      name: item.name,
      contribution: 0,
      contributionPct: 0,
      rawContribution: 0,
    }));
  }

  return rawTop.map((item) => {
    const normalizedContribution = toNumber(item.rawContribution, 0) / total;
    return {
      name: item.name,
      contribution: round(normalizedContribution, 4),
      contributionPct: round(normalizedContribution * 100, 1),
      rawContribution: round(item.rawContribution, 4),
    };
  });
}

function buildExplanation(topFeatures = []) {
  const labels = {
    proteinMatch: 'protein target fit',
    calorieFit: 'calorie budget alignment',
    preferenceMatch: 'diet and cuisine preference',
    distanceScore: 'nearby convenience',
    historySimilarity: 'history similarity',
    allergySafe: 'known-allergen check (not safety verification)',
    timeOfDay: 'time-of-day fit',
    dayOfWeek: 'weekday/weekend pattern fit',
    mealContextFit: 'meal context fit',
    recentBehaviorTrend: 'recent behavior trend',
    macroGapFit: 'macro gap alignment',
    activityLevel: 'activity-aware fit',
    interactionAffinity: 'interaction affinity',
  };

  const names = topFeatures.map((item) => labels[item.name] || item.name);
  if (!names.length) {
    return 'Chosen as a balanced option for your current context.';
  }
  if (names.length === 1) {
    return `Chosen because it strongly matches ${names[0]}.`;
  }
  if (names.length === 2) {
    return `Chosen because it best matches ${names[0]} and ${names[1]}.`;
  }

  return `Chosen because it balances ${names[0]}, ${names[1]}, and ${names[2]}.`;
}

function getExperimentGroup(userId) {
  const hash = crypto.createHash('sha1').update(String(userId || '')).digest('hex');
  const bucket = parseInt(hash.slice(0, 2), 16) % 2;
  return bucket === 0 ? 'A' : 'B';
}

function normalizeMode(value) {
  return normalizeText(value).replace(/[\s_]+/g, '-');
}

function mealContextFitForCandidate(candidate = {}, mode = '') {
  const intent = normalizeMode(mode);
  if (!intent) {
    return 0.55;
  }

  const hasOrderLinks = Boolean(candidate.orderLinks?.uberEats || candidate.orderLinks?.doorDash);
  const hasDirections = Boolean(candidate.visitLink);
  const isRecipeLike = Boolean(
    candidate.recipeName ||
      candidate.recipe ||
      (Array.isArray(candidate.ingredients) && candidate.ingredients.length)
  );

  if (intent.includes('delivery')) {
    return hasOrderLinks ? 0.95 : 0.45;
  }
  if (intent.includes('pickup') || intent.includes('walking') || intent.includes('go-there')) {
    return hasDirections ? 0.9 : 0.5;
  }
  if (intent.includes('eat-in') || intent.includes('recipe')) {
    return isRecipeLike ? 0.95 : 0.5;
  }
  if (intent.includes('scan')) {
    return 0.7;
  }

  return 0.6;
}

function macroGapFitForCandidate(candidate = {}, remainingNutrition = {}) {
  const nutrition = candidate.nutrition || candidate.nutritionEstimate || {};
  const remaining = {
    protein: Math.max(0, toNumber(remainingNutrition.protein, 0)),
    carbs: Math.max(0, toNumber(remainingNutrition.carbs, 0)),
    fats: Math.max(0, toNumber(remainingNutrition.fats, 0)),
    fiber: Math.max(0, toNumber(remainingNutrition.fiber, 0)),
  };
  const candidateMacros = {
    protein: Math.max(0, toNumber(nutrition.protein, 0)),
    carbs: Math.max(0, toNumber(nutrition.carbs, 0)),
    fats: Math.max(0, toNumber(nutrition.fats, 0)),
    fiber: Math.max(0, toNumber(nutrition.fiber, 0)),
  };

  const keys = Object.keys(remaining).filter((key) => remaining[key] > 0);
  if (!keys.length) {
    return 0.6;
  }

  const scores = keys.map((key) => {
    const target = Math.max(remaining[key], 1);
    const diffRatio = Math.abs(candidateMacros[key] - target) / target;
    return clamp(1 - diffRatio, 0, 1);
  });

  return scores.reduce((sum, value) => sum + value, 0) / scores.length;
}

function activityLevelFromIoT(iotContext = {}) {
  const explicit = toNumber(iotContext.activityLevelNormalized, NaN);
  if (Number.isFinite(explicit)) {
    return clamp(explicit, 0, 1);
  }

  const steps = Math.max(0, toNumber(iotContext.steps, 0));
  const caloriesBurned = Math.max(0, toNumber(iotContext.caloriesBurned, 0));
  const stepsScore = clamp(steps / 9000, 0, 1);
  const burnScore = clamp(caloriesBurned / 650, 0, 1);
  return clamp(stepsScore * 0.6 + burnScore * 0.4, 0, 1);
}

function interactionAffinityForCandidate(candidate = {}, historyMeals = []) {
  const historyScore = toNumber(candidate.recommendation?.features?.historyScore, NaN);
  const name = normalizeNameKey(candidate.foodName || candidate.name || candidate.title || '');
  if (!name) {
    return Number.isFinite(historyScore) ? clamp(historyScore, 0, 1) : 0.5;
  }

  const tokenSet = new Set(name.split(/\s+/).filter(Boolean));
  let overlapCount = 0;
  let checked = 0;
  (historyMeals || []).slice(0, 120).forEach((meal) => {
    const mealName = normalizeNameKey(meal.foodName || meal.name || '');
    if (!mealName) return;
    checked += 1;
    const mealTokens = new Set(mealName.split(/\s+/).filter(Boolean));
    const overlap = [...tokenSet].some((token) => mealTokens.has(token));
    if (overlap) {
      overlapCount += 1;
    }
  });

  const overlapRatio = checked ? overlapCount / checked : 0;
  if (!Number.isFinite(historyScore)) {
    return clamp(overlapRatio, 0, 1);
  }

  return clamp(historyScore * 0.6 + overlapRatio * 0.4, 0, 1);
}

function recentBehaviorTrendScore(behaviorProfile = {}, mode = '') {
  const drift = clamp(toNumber(behaviorProfile?.behaviorDriftScore, 0), 0, 1);
  const decision = behaviorProfile?.decisionPreferences || {};
  const intent = normalizeMode(mode);
  let modePreference = 0.5;

  if (intent.includes('delivery')) {
    modePreference = clamp(toNumber(decision.delivery, 0.5), 0, 1);
  } else if (intent.includes('pickup') || intent.includes('walking') || intent.includes('go-there')) {
    modePreference = clamp(toNumber(decision.pickup, 0.5), 0, 1);
  } else if (intent.includes('eat-in') || intent.includes('recipe')) {
    modePreference = clamp(toNumber(decision.eatIn, 0.5), 0, 1);
  } else if (intent.includes('scan')) {
    modePreference = clamp(toNumber(decision.scan, 0.5), 0, 1);
  }

  return clamp((1 - drift) * 0.6 + modePreference * 0.4, 0, 1);
}

function featurePayloadFromRecommendation(candidate = {}, context = {}) {
  const recommendation = candidate.recommendation || {};
  const features = recommendation.features || {};
  const factors = recommendation.factors || {};
  const hasAllergyWarning = Array.isArray(candidate.allergyWarnings) && candidate.allergyWarnings.length > 0;
  const temporal = featureService.getTemporalFeatures(context.nowDate || new Date());
  const mode = context.intent || context.mode || '';
  const remainingNutrition = context.remainingNutrition || {};
  const behaviorProfile = context.behaviorProfile || {};
  const iotContext = context.iotContext || {};
  const historyMeals = Array.isArray(context.historyMeals) ? context.historyMeals : [];

  return featureService.normalizeRawFeatures({
    proteinMatch: factors.proteinMatch ?? features.macroMatch ?? 0,
    calorieFit: factors.calorieFit ?? features.calorieFit ?? 0,
    preferenceMatch: factors.preferenceMatch ?? features.userPreference ?? 0,
    distanceScore: factors.distanceScore ?? features.proximityScore ?? 0,
    historySimilarity: features.historyScore ?? 0,
    allergySafe: hasAllergyWarning ? 0 : 1 - clamp(toNumber(features.allergyPenalty, 0), 0, 1),
    timeOfDay: temporal.timeOfDay,
    dayOfWeek: temporal.dayOfWeek,
    mealContextFit: mealContextFitForCandidate(candidate, mode),
    recentBehaviorTrend: recentBehaviorTrendScore(behaviorProfile, mode),
    macroGapFit: macroGapFitForCandidate(candidate, remainingNutrition),
    activityLevel: activityLevelFromIoT(iotContext),
    interactionAffinity: interactionAffinityForCandidate(candidate, historyMeals),
  });
}

function buildTrainingDataset(interactions = []) {
  const rows = [];

  (interactions || []).forEach((row) => {
    if (!row || !row.features || typeof row.features !== 'object') {
      return;
    }

    let label = null;
    if (['selected', 'save', 'helpful'].includes(normalizeText(row.action))) {
      label = 1;
    } else if (['not_interested', 'ignored'].includes(normalizeText(row.action))) {
      label = 0;
    } else if (row.eventType === 'chosen') {
      label = 1;
    } else if (row.eventType === 'shown') {
      label = toNumber(row.chosen, 0) > 0 ? 1 : 0;
    } else if (row.chosen === 0 || row.chosen === 1) {
      label = toNumber(row.chosen, 0);
    }

    if (label === null) {
      return;
    }

    const temporal = featureService.getTemporalFeatures(row.createdAt);
    const normalized = featureService.normalizeRawFeatures({
      ...row.features,
      timeOfDay:
        row.features.timeOfDay === undefined ? row.context?.timeOfDay ?? temporal.timeOfDay : row.features.timeOfDay,
      dayOfWeek:
        row.features.dayOfWeek === undefined ? row.context?.dayOfWeek ?? temporal.dayOfWeek : row.features.dayOfWeek,
    });

    rows.push({
      features: normalized,
      y: label > 0 ? 1 : 0,
    });
  });

  const positives = rows.filter((row) => row.y === 1);
  const negatives = rows.filter((row) => row.y === 0);
  const maxNegatives = Math.max(positives.length * 3, 120);
  const sampledNegatives = negatives.slice(0, maxNegatives);

  return [...positives, ...sampledNegatives];
}

function buildPreparedDataset(rows = [], featureStats = DEFAULT_FEATURE_STATS) {
  return (rows || []).map((row) => ({
    x: featureService.buildFeatureVector(row.features, featureStats),
    y: row.y,
    features: row.features,
  }));
}

function gradientDescentTrain(dataset, initialWeights, options = {}) {
  if (!dataset.length) {
    return normalizeArrayLength(initialWeights);
  }

  const weights = normalizeArrayLength(initialWeights);
  const alpha = toNumber(options.learningRate, DEFAULT_LEARNING_RATE);
  const lambda = toNumber(options.regularization, DEFAULT_L2_LAMBDA);
  const iterations = Math.max(150, Math.min(1400, toNumber(options.iterations, 520)));
  const dimension = weights.length;

  for (let step = 0; step < iterations; step += 1) {
    const gradients = Array.from({ length: dimension }, () => 0);

    for (let i = 0; i < dataset.length; i += 1) {
      const row = dataset[i];
      const prediction = sigmoid(dot(weights, row.x));
      const error = prediction - row.y;

      for (let j = 0; j < dimension; j += 1) {
        gradients[j] += error * row.x[j];
      }
    }

    for (let j = 0; j < dimension; j += 1) {
      const regularization = j === 0 ? 0 : 2 * lambda * weights[j];
      weights[j] -= alpha * ((gradients[j] / dataset.length) + regularization);
    }
  }

  return normalizeArrayLength(weights);
}

function appendWeightHistory(model = {}) {
  const history = Array.isArray(model.weightHistory) ? model.weightHistory.slice(-23) : [];
  history.push({
    timestamp: new Date().toISOString(),
    weights: [...normalizeArrayLength(model.weights)],
    sampleSize: Math.max(0, toNumber(model.sampleSize, 0)),
  });
  return history;
}

async function persistModel(userId, model) {
  const payload = {
    ...model,
    weights: normalizeArrayLength(model.weights),
    globalWeights: normalizeArrayLength(model.globalWeights || model.weights),
    featureStats: cloneFeatureStats(model.featureStats || DEFAULT_FEATURE_STATS),
    sampleSize: Math.max(0, toNumber(model.sampleSize, 0)),
    learningRate: toNumber(model.learningRate, DEFAULT_LEARNING_RATE),
    l2Lambda: toNumber(model.l2Lambda, DEFAULT_L2_LAMBDA),
    weightHistory: Array.isArray(model.weightHistory) ? model.weightHistory.slice(-24) : [],
    updatedAt: new Date().toISOString(),
  };

  await userService.updateUser(userId, {
    mlRecommendationModel: payload,
  });

  return payload;
}

async function getGlobalModel(options = {}) {
  const force = Boolean(options.force);
  if (!force && globalModelCache.model && Date.now() < globalModelCache.expiresAt) {
    return globalModelCache.model;
  }

  const interactions = await recommendationInteractionModel.listAllInteractions(6000);
  const rows = buildTrainingDataset(interactions);
  const positives = rows.filter((row) => row.y === 1).length;
  const negatives = rows.filter((row) => row.y === 0).length;
  const enough = rows.length >= 60 && positives >= 12 && negatives >= 20;
  const featureStats = featureService.computeFeatureStats(rows.map((row) => row.features), DEFAULT_FEATURE_STATS);

  let weights = [...DEFAULT_LOGISTIC_WEIGHTS];
  if (enough) {
    const prepared = buildPreparedDataset(rows, featureStats);
    weights = gradientDescentTrain(prepared, DEFAULT_LOGISTIC_WEIGHTS, {
      learningRate: DEFAULT_LEARNING_RATE,
      regularization: DEFAULT_L2_LAMBDA,
      iterations: 640,
    });
  }

  const model = {
    version: 'logreg_global_v2',
    trained: enough,
    sampleSize: rows.length,
    weights: normalizeArrayLength(weights),
    featureStats,
    updatedAt: new Date().toISOString(),
    trainedAt: enough ? new Date().toISOString() : null,
    reason: enough ? 'population_trained' : 'population_default',
  };

  globalModelCache = {
    model,
    expiresAt: Date.now() + GLOBAL_MODEL_CACHE_TTL_MS,
  };

  return model;
}

async function getUserModel(userOrId) {
  const base = getDefaultModel();
  const globalModel = await getGlobalModel();

  let user = userOrId;
  if (!user || typeof user !== 'object') {
    user = await userService.getUserById(userOrId);
  }

  if (!user || !user.mlRecommendationModel || typeof user.mlRecommendationModel !== 'object') {
    return {
      ...base,
      weights: [...globalModel.weights],
      globalWeights: [...globalModel.weights],
      featureStats: cloneFeatureStats(globalModel.featureStats),
      coldStart: true,
    };
  }

  const model = user.mlRecommendationModel;
  const userWeights = normalizeArrayLength(model.weights);
  const userSampleSize = Math.max(0, toNumber(model.sampleSize, 0));
  const coldStart = userSampleSize < 12;
  const blendedWeights = coldStart
    ? userWeights.map((weight, index) => round(weight * 0.35 + globalModel.weights[index] * 0.65, 6))
    : userWeights;

  return {
    ...base,
    ...model,
    weights: normalizeArrayLength(blendedWeights),
    globalWeights: normalizeArrayLength(globalModel.weights),
    featureStats: cloneFeatureStats(model.featureStats || globalModel.featureStats),
    learningRate: toNumber(model.learningRate, DEFAULT_LEARNING_RATE),
    l2Lambda: toNumber(model.l2Lambda, DEFAULT_L2_LAMBDA),
    sampleSize: userSampleSize,
    weightHistory: Array.isArray(model.weightHistory) ? model.weightHistory.slice(-24) : [],
    coldStart,
  };
}

async function trainModel(userId, options = {}) {
  const [user, interactions, globalModel] = await Promise.all([
    userService.getUserById(userId),
    recommendationInteractionModel.listInteractionsByUser(userId, 2600),
    getGlobalModel(),
  ]);

  const currentModel = await getUserModel(user || userId);
  const rows = buildTrainingDataset(interactions);
  const positives = rows.filter((row) => row.y === 1).length;
  const negatives = rows.filter((row) => row.y === 0).length;
  const enough = rows.length >= 36 && positives >= 6 && negatives >= 10;

  if (!enough) {
    const fallback = {
      ...currentModel,
      trained: false,
      reason: 'insufficient_data',
      trainingSampleSize: rows.length,
      sampleSize: rows.length,
      weights: normalizeArrayLength(globalModel.weights),
      globalWeights: normalizeArrayLength(globalModel.weights),
      featureStats: cloneFeatureStats(globalModel.featureStats),
      coldStart: true,
    };
    fallback.weightHistory = appendWeightHistory(fallback);
    await persistModel(userId, fallback);
    return fallback;
  }

  const featureStats = featureService.computeFeatureStats(
    rows.map((row) => row.features),
    currentModel.featureStats || globalModel.featureStats
  );
  const prepared = buildPreparedDataset(rows, featureStats);
  const nextWeights = gradientDescentTrain(prepared, currentModel.weights, {
    learningRate: options.learningRate ?? currentModel.learningRate ?? DEFAULT_LEARNING_RATE,
    regularization: options.regularization ?? currentModel.l2Lambda ?? DEFAULT_L2_LAMBDA,
    iterations: options.iterations ?? 560,
  });

  const trainedModel = {
    ...currentModel,
    version: 'logreg_v2',
    trained: true,
    coldStart: false,
    reason: 'user_trained',
    trainingSampleSize: rows.length,
    sampleSize: rows.length,
    learningRate: toNumber(options.learningRate, currentModel.learningRate || DEFAULT_LEARNING_RATE),
    l2Lambda: toNumber(options.regularization, currentModel.l2Lambda || DEFAULT_L2_LAMBDA),
    weights: nextWeights,
    globalWeights: normalizeArrayLength(globalModel.weights),
    featureStats,
    trainedAt: new Date().toISOString(),
  };
  trainedModel.weightHistory = appendWeightHistory(trainedModel);

  await persistModel(userId, trainedModel);
  return trainedModel;
}

function predictScore(features, weights = DEFAULT_LOGISTIC_WEIGHTS, featureStats = DEFAULT_FEATURE_STATS) {
  const safeWeights = normalizeArrayLength(weights);
  const safeStats = cloneFeatureStats(featureStats);
  const vector = featureService.buildFeatureVector(features, safeStats);
  return sigmoid(dot(safeWeights, vector));
}

async function onlineUpdate(userId, features, label, options = {}) {
  const model = await getUserModel(userId);
  const normalizedFeatures = featureService.normalizeRawFeatures(features);
  const x = featureService.buildFeatureVector(normalizedFeatures, model.featureStats);
  const y = clamp(toNumber(label, 0), 0, 1);
  const alpha = toNumber(options.learningRate, model.learningRate || DEFAULT_LEARNING_RATE);
  const lambda = toNumber(options.regularization, model.l2Lambda || DEFAULT_L2_LAMBDA);
  const weights = normalizeArrayLength(model.weights);
  const prediction = sigmoid(dot(weights, x));
  const error = prediction - y;

  const nextWeights = weights.map((weight, index) => {
    const regularization = index === 0 ? 0 : 2 * lambda * weight;
    return weight - alpha * ((error * x[index]) + regularization);
  });

  const nextModel = {
    ...model,
    trained: true,
    coldStart: false,
    reason: 'online_update',
    weights: normalizeArrayLength(nextWeights),
    sampleSize: Math.max(0, toNumber(model.sampleSize, 0)) + 1,
    learningRate: alpha,
    l2Lambda: lambda,
    trainedAt: model.trainedAt || new Date().toISOString(),
  };
  nextModel.weightHistory = appendWeightHistory(nextModel);

  await persistModel(userId, nextModel);
  return nextModel;
}

function normalizeNameKey(value) {
  return normalizeText(value).replace(/[^a-z0-9]+/g, ' ').trim();
}

function resolveBestMatchingShown(shownRows = [], payload = {}) {
  const targetName = normalizeNameKey(payload.foodName || payload.itemName || '');
  if (!targetName) {
    return null;
  }

  const targetTokens = targetName.split(/\s+/).filter(Boolean);
  const createdAt = payload.createdAt ? new Date(payload.createdAt) : new Date();

  let winner = null;
  let winnerScore = -1;

  shownRows.forEach((row) => {
    const rowName = normalizeNameKey(row.itemName || '');
    if (!rowName) {
      return;
    }

    const rowTokens = rowName.split(/\s+/).filter(Boolean);
    const overlap = rowTokens.filter((token) => targetTokens.includes(token)).length;
    const union = new Set([...rowTokens, ...targetTokens]).size || 1;
    const jaccard = overlap / union;

    const rowDate = new Date(row.createdAt || createdAt);
    const hoursDiff = Math.abs(createdAt.getTime() - rowDate.getTime()) / 3600000;
    const timeScore = clamp(1 - hoursDiff / 24, 0, 1);

    const score = jaccard * 0.75 + timeScore * 0.25;
    if (score > winnerScore) {
      winner = row;
      winnerScore = score;
    }
  });

  if (winnerScore < 0.18) {
    return null;
  }

  return winner;
}

async function logShownInteractions(userId, candidates = [], context = {}) {
  if (!Array.isArray(candidates) || !candidates.length) {
    return { logged: 0 };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const temporal = featureService.getTemporalFeatures(now);
  const selected = candidates.slice(0, 8);

  const records = selected.map((candidate) => {
    const features = featurePayloadFromRecommendation(candidate, { nowDate: now });
    return {
      id: crypto.randomUUID(),
      userId,
      domain: 'food',
      eventType: 'shown',
      action: 'shown',
      itemName: String(candidate.foodName || candidate.name || '').trim() || 'Recommended item',
      sourceType: String(context.intent || context.mode || candidate.sourceType || 'recommendation').toLowerCase(),
      recommendationScore: toNumber(candidate.recommendation?.score, 0),
      predictedProbability: toNumber(candidate.recommendation?.probability, 0),
      modelVariant: String(candidate.recommendation?.modelVariant || context.modelVariant || 'heuristic'),
      experimentGroup: String(context.experimentGroup || 'A'),
      winnerMode: candidate.recommendation?.winnerMode?.id || null,
      candidateRank: toNumber(candidate.recommendation?.rank, 0),
      chosen: 0,
      features,
      context: {
        mode: String(context.intent || context.mode || '').toLowerCase() || null,
        contextType: String(context.intent || context.mode || '').toLowerCase() || null,
        keyword: String(context.keyword || '').trim() || null,
        distance: Number.isFinite(Number(candidate.distance)) ? Number(candidate.distance) : null,
        cuisine: String(candidate.cuisineType || candidate.cuisine || '').trim() || null,
        recommendationReason: candidate.recommendation?.reason || candidate.recommendation?.message || null,
        mealType: context.mealType || null,
        allergyWarnings: Array.isArray(candidate.allergyWarnings) ? candidate.allergyWarnings : [],
        timeOfDay: temporal.timeOfDay,
        dayOfWeek: temporal.dayOfWeek,
      },
      nutrition: {
        calories: Math.max(0, toNumber(candidate.nutrition?.calories ?? candidate.nutritionEstimate?.calories, 0)),
        protein: Math.max(0, toNumber(candidate.nutrition?.protein ?? candidate.nutritionEstimate?.protein, 0)),
        carbs: Math.max(0, toNumber(candidate.nutrition?.carbs ?? candidate.nutritionEstimate?.carbs, 0)),
        fats: Math.max(0, toNumber(candidate.nutrition?.fats ?? candidate.nutritionEstimate?.fats, 0)),
        fiber: Math.max(0, toNumber(candidate.nutrition?.fiber ?? candidate.nutritionEstimate?.fiber, 0)),
      },
      createdAt: nowIso,
    };
  });

  await recommendationInteractionModel.createInteractions(records);

  return { logged: selected.length };
}

async function logChoiceAndLearn(userId, payload = {}) {
  const createdAt = payload.createdAt || new Date().toISOString();
  const recent = await recommendationInteractionModel.listInteractionsByUser(userId, 1200);
  const shownRows = recent.filter((row) => row.eventType === 'shown' && row.features);
  const matchedShown = resolveBestMatchingShown(shownRows, payload);
  const temporal = featureService.getTemporalFeatures(createdAt);

  const features = featureService.normalizeRawFeatures(
    matchedShown?.features || payload.features || {
      proteinMatch: 0.5,
      calorieFit: 0.5,
      preferenceMatch: 0.5,
      distanceScore: 0.5,
      historySimilarity: 0.5,
      allergySafe: Array.isArray(payload.allergyWarnings) && payload.allergyWarnings.length ? 0 : 1,
      timeOfDay: temporal.timeOfDay,
      dayOfWeek: temporal.dayOfWeek,
    }
  );

  const experimentGroup = matchedShown?.experimentGroup || getExperimentGroup(userId);
  const modelVariant = matchedShown?.modelVariant || (experimentGroup === 'B' ? 'ml' : 'heuristic');
  const model = await getUserModel(userId);
  const probability = predictScore(features, model.weights, model.featureStats);

  await recommendationInteractionModel.createInteraction({
    id: crypto.randomUUID(),
    userId,
    eventType: 'chosen',
    itemName: String(payload.foodName || payload.itemName || matchedShown?.itemName || '').trim() || 'Chosen meal',
    sourceType: String(payload.sourceType || payload.source || matchedShown?.sourceType || 'meal').toLowerCase(),
    recommendationScore: toNumber(payload.recommendationScore, matchedShown?.recommendationScore || 0),
    predictedProbability: probability,
    modelVariant,
    experimentGroup,
    winnerMode: matchedShown?.winnerMode || null,
    candidateRank: toNumber(matchedShown?.candidateRank, 0),
    chosen: 1,
    features,
    context: {
      mode: payload.mode || matchedShown?.context?.mode || null,
      keyword: payload.keyword || matchedShown?.context?.keyword || null,
      distance: Number.isFinite(Number(payload.distance))
        ? Number(payload.distance)
        : toNumber(matchedShown?.context?.distance, null),
      recommendationReason: payload.recommendationReason || matchedShown?.context?.recommendationReason || null,
      mealType: payload.mealType || matchedShown?.context?.mealType || null,
      allergyWarnings: Array.isArray(payload.allergyWarnings)
        ? payload.allergyWarnings
        : Array.isArray(matchedShown?.context?.allergyWarnings)
          ? matchedShown.context.allergyWarnings
          : [],
      followedWinner: toNumber(matchedShown?.candidateRank, 0) === 1,
      timeOfDay: temporal.timeOfDay,
      dayOfWeek: temporal.dayOfWeek,
    },
    nutrition: {
      calories: Math.max(0, toNumber(payload.calories, 0)),
      protein: Math.max(0, toNumber(payload.protein, 0)),
      carbs: Math.max(0, toNumber(payload.carbs, 0)),
      fats: Math.max(0, toNumber(payload.fats, 0)),
      fiber: Math.max(0, toNumber(payload.fiber, 0)),
    },
    createdAt,
  });

  const updatedModel = await onlineUpdate(userId, features, 1, {
    learningRate: model.learningRate || DEFAULT_LEARNING_RATE,
    regularization: model.l2Lambda || DEFAULT_L2_LAMBDA,
  });

  if (updatedModel.sampleSize > 0 && updatedModel.sampleSize % 10 === 0) {
    await trainModel(userId, {
      learningRate: updatedModel.learningRate,
      regularization: updatedModel.l2Lambda,
      iterations: 420,
    });
  }

  return {
    matchedRecommendation: Boolean(matchedShown),
    modelVariant,
    experimentGroup,
  };
}

function rescoreCandidatesWithModel(candidates = [], model, options = {}) {
  const userModel = model || getDefaultModel();
  const variant = String(options.modelVariant || 'heuristic');
  const experimentGroup = String(options.experimentGroup || 'A');
  const nowDate = options.nowDate || new Date();

  const enriched = (candidates || []).map((candidate) => {
    const recommendation = candidate.recommendation || {};
    const features = featurePayloadFromRecommendation(candidate, {
      nowDate,
      intent: options.intent || options.mode || null,
      remainingNutrition: options.remainingNutrition || {},
      behaviorProfile: options.behaviorProfile || null,
      iotContext: options.iotContext || null,
      historyMeals: options.historyMeals || [],
    });
    const probability = predictScore(features, userModel.weights, userModel.featureStats);
    const topFeatures = buildTopFeatureSignals(features, userModel.weights, userModel.featureStats).slice(0, 3);
    const explanation = buildExplanation(topFeatures);
    const heuristicScore = toNumber(recommendation.score, 0);
    const mlScore = probability * 100;
    const blendedScore = variant === 'ml' ? mlScore * 0.8 + heuristicScore * 0.2 : heuristicScore;

    return {
      ...candidate,
      recommendation: {
        ...recommendation,
        probability: round(probability, 4),
        confidencePct: round(probability * 100, 1),
        topFeatures,
        explanation,
        modelVariant: variant,
        experimentGroup,
        mlScore: round(mlScore, 2),
        score: round(blendedScore, 2),
        reason: recommendation.reason || explanation,
      },
    };
  });

  const ranked = [...enriched].sort((a, b) => {
    const scoreDiff = toNumber(b.recommendation?.score, 0) - toNumber(a.recommendation?.score, 0);
    if (scoreDiff !== 0) {
      return scoreDiff;
    }

    const aDistance = Number.isFinite(Number(a.distance)) ? Number(a.distance) : Number.POSITIVE_INFINITY;
    const bDistance = Number.isFinite(Number(b.distance)) ? Number(b.distance) : Number.POSITIVE_INFINITY;
    return aDistance - bDistance;
  });

  return ranked.map((item, index) => ({
    ...item,
    recommendation: {
      ...item.recommendation,
      rank: index + 1,
      winnerTakeAllSelected: index === 0,
    },
  }));
}

function computeBinaryClassificationMetrics(
  rows = [],
  modelWeights = DEFAULT_LOGISTIC_WEIGHTS,
  featureStats = DEFAULT_FEATURE_STATS
) {
  if (!rows.length) {
    return {
      accuracy: 0,
      precision: 0,
      recall: 0,
      auc: 0,
      size: 0,
    };
  }

  const scored = rows.map((row) => {
    const probability = predictScore(row.features, modelWeights, featureStats);
    const predicted = probability >= 0.5 ? 1 : 0;
    return {
      probability,
      predicted,
      actual: row.label,
    };
  });

  let tp = 0;
  let tn = 0;
  let fp = 0;
  let fn = 0;

  scored.forEach((row) => {
    if (row.actual === 1 && row.predicted === 1) tp += 1;
    if (row.actual === 0 && row.predicted === 0) tn += 1;
    if (row.actual === 0 && row.predicted === 1) fp += 1;
    if (row.actual === 1 && row.predicted === 0) fn += 1;
  });

  const accuracy = (tp + tn) / Math.max(scored.length, 1);
  const precision = tp / Math.max(tp + fp, 1);
  const recall = tp / Math.max(tp + fn, 1);

  const positives = scored.filter((row) => row.actual === 1);
  const negatives = scored.filter((row) => row.actual === 0);
  let auc = 0.5;

  if (positives.length && negatives.length) {
    let wins = 0;
    let totalPairs = 0;
    positives.forEach((pos) => {
      negatives.forEach((neg) => {
        totalPairs += 1;
        if (pos.probability > neg.probability) {
          wins += 1;
        } else if (pos.probability === neg.probability) {
          wins += 0.5;
        }
      });
    });
    auc = wins / Math.max(totalPairs, 1);
  }

  return {
    accuracy: round(accuracy, 4),
    precision: round(precision, 4),
    recall: round(recall, 4),
    auc: round(auc, 4),
    size: scored.length,
  };
}

function featureNormalization(features = {}, featureStats = DEFAULT_FEATURE_STATS) {
  if (!featureStats) {
    return featureService.normalizeRawFeatures(features);
  }
  return featureService.normalizeRawFeatures(features);
}

async function persistContentModel(userId, model) {
  const payload = {
    ...model,
    weights: normalizeContentArrayLength(model.weights),
    globalWeights: normalizeContentArrayLength(model.globalWeights || model.weights),
    featureStats: cloneContentFeatureStats(model.featureStats || DEFAULT_CONTENT_FEATURE_STATS),
    sampleSize: Math.max(0, toNumber(model.sampleSize, 0)),
    learningRate: toNumber(model.learningRate, DEFAULT_LEARNING_RATE),
    l2Lambda: toNumber(model.l2Lambda, DEFAULT_L2_LAMBDA),
    updatedAt: new Date().toISOString(),
  };

  await userService.updateUser(userId, {
    contentRecommendationModel: payload,
  });

  return payload;
}

function buildContentTrainingDataset(interactions = []) {
  return (interactions || [])
    .map((row) => {
      if (!row || !row.features || typeof row.features !== 'object') {
        return null;
      }

      let label = null;
      if (row.selected === true || ['selected', 'helpful', 'save'].includes(normalizeText(row.action))) {
        label = 1;
      } else if (row.selected === false || ['shown', 'dismissed', 'not_interested'].includes(normalizeText(row.action))) {
        label = 0;
      }

      if (label === null) {
        return null;
      }

      return {
        features: featureService.normalizeRawContentFeatures(row.features),
        y: label,
      };
    })
    .filter(Boolean);
}

function predictContentScore(
  features,
  weights = DEFAULT_CONTENT_LOGISTIC_WEIGHTS,
  featureStats = DEFAULT_CONTENT_FEATURE_STATS
) {
  const safeWeights = normalizeContentArrayLength(weights);
  const safeStats = cloneContentFeatureStats(featureStats);
  const vector = featureService.buildContentFeatureVector(features, safeStats);
  return sigmoid(dot(safeWeights, vector));
}

async function getUserContentModel(userOrId) {
  const defaults = getDefaultContentModel();

  let user = userOrId;
  if (!user || typeof user !== 'object') {
    user = await userService.getUserById(userOrId);
  }

  if (!user || !user.contentRecommendationModel || typeof user.contentRecommendationModel !== 'object') {
    return defaults;
  }

  const model = user.contentRecommendationModel;
  const sampleSize = Math.max(0, toNumber(model.sampleSize, 0));
  const coldStart = sampleSize < 12;

  return {
    ...defaults,
    ...model,
    weights: normalizeContentArrayLength(model.weights),
    globalWeights: normalizeContentArrayLength(model.globalWeights || DEFAULT_CONTENT_LOGISTIC_WEIGHTS),
    featureStats: cloneContentFeatureStats(model.featureStats || DEFAULT_CONTENT_FEATURE_STATS),
    sampleSize,
    coldStart,
  };
}

async function trainContentModel(userId, options = {}) {
  const [user, interactions] = await Promise.all([
    userService.getUserById(userId),
    userContentInteractionModel.listInteractionsByUser(userId, 2600),
  ]);
  const currentModel = await getUserContentModel(user || userId);
  const rows = buildContentTrainingDataset(interactions);
  const positives = rows.filter((row) => row.y === 1).length;
  const negatives = rows.filter((row) => row.y === 0).length;
  const enough = rows.length >= 24 && positives >= 5 && negatives >= 5;

  if (!enough) {
    const fallback = {
      ...currentModel,
      trained: false,
      coldStart: true,
      reason: 'insufficient_data',
      sampleSize: rows.length,
      weights: normalizeContentArrayLength(DEFAULT_CONTENT_LOGISTIC_WEIGHTS),
      globalWeights: normalizeContentArrayLength(DEFAULT_CONTENT_LOGISTIC_WEIGHTS),
      featureStats: cloneContentFeatureStats(DEFAULT_CONTENT_FEATURE_STATS),
    };

    await persistContentModel(userId, fallback);
    return fallback;
  }

  const featureStats = featureService.computeContentFeatureStats(
    rows.map((row) => row.features),
    currentModel.featureStats || DEFAULT_CONTENT_FEATURE_STATS
  );
  const prepared = rows.map((row) => ({
    x: featureService.buildContentFeatureVector(row.features, featureStats),
    y: row.y,
  }));
  const nextWeights = gradientDescentTrain(prepared, currentModel.weights, {
    learningRate: options.learningRate ?? currentModel.learningRate ?? DEFAULT_LEARNING_RATE,
    regularization: options.regularization ?? currentModel.l2Lambda ?? DEFAULT_L2_LAMBDA,
    iterations: options.iterations ?? 420,
  });

  const trained = {
    ...currentModel,
    version: 'content_logreg_v1',
    trained: true,
    coldStart: false,
    sampleSize: rows.length,
    weights: normalizeContentArrayLength(nextWeights),
    globalWeights: normalizeContentArrayLength(DEFAULT_CONTENT_LOGISTIC_WEIGHTS),
    featureStats,
    learningRate: toNumber(options.learningRate, currentModel.learningRate || DEFAULT_LEARNING_RATE),
    l2Lambda: toNumber(options.regularization, currentModel.l2Lambda || DEFAULT_L2_LAMBDA),
    trainedAt: new Date().toISOString(),
  };

  await persistContentModel(userId, trained);
  return trained;
}

async function onlineUpdateContentModel(userId, features, label, options = {}) {
  const model = await getUserContentModel(userId);
  const normalizedFeatures = featureService.normalizeRawContentFeatures(features);
  const x = featureService.buildContentFeatureVector(normalizedFeatures, model.featureStats);
  const y = clamp(toNumber(label, 0), 0, 1);
  const alpha = toNumber(options.learningRate, model.learningRate || DEFAULT_LEARNING_RATE);
  const lambda = toNumber(options.regularization, model.l2Lambda || DEFAULT_L2_LAMBDA);
  const weights = normalizeContentArrayLength(model.weights);
  const prediction = sigmoid(dot(weights, x));
  const error = prediction - y;

  const nextWeights = weights.map((weight, index) => {
    const regularization = index === 0 ? 0 : 2 * lambda * weight;
    return weight - alpha * ((error * x[index]) + regularization);
  });

  const nextModel = {
    ...model,
    trained: true,
    coldStart: false,
    reason: 'online_update',
    weights: normalizeContentArrayLength(nextWeights),
    sampleSize: Math.max(0, toNumber(model.sampleSize, 0)) + 1,
    learningRate: alpha,
    l2Lambda: lambda,
    trainedAt: model.trainedAt || new Date().toISOString(),
  };

  await persistContentModel(userId, nextModel);

  if (nextModel.sampleSize > 0 && nextModel.sampleSize % 20 === 0) {
    try {
      await trainContentModel(userId, {
        learningRate: nextModel.learningRate,
        regularization: nextModel.l2Lambda,
        iterations: 300,
      });
    } catch (error) {
      // Background retraining should never block user flow.
    }
  }

  return nextModel;
}

module.exports = {
  FEATURE_KEYS,
  CONTENT_FEATURE_KEYS,
  DEFAULT_LOGISTIC_WEIGHTS,
  DEFAULT_CONTENT_LOGISTIC_WEIGHTS,
  DEFAULT_FEATURE_STATS,
  DEFAULT_CONTENT_FEATURE_STATS,
  featureNormalization,
  predictScore,
  getDefaultModel,
  getDefaultContentModel,
  getGlobalModel,
  getUserModel,
  getUserContentModel,
  getExperimentGroup,
  trainModel,
  trainContentModel,
  onlineUpdate,
  onlineUpdateContentModel,
  logShownInteractions,
  logChoiceAndLearn,
  rescoreCandidatesWithModel,
  featurePayloadFromRecommendation,
  computeBinaryClassificationMetrics,
  predictContentScore,
};
