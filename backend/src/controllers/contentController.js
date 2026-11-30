const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/appError');
const { sendSuccess } = require('../utils/response');
const { withTimeout } = require('../utils/timeout');
const contentRecommendationService = require('../services/contentRecommendationService');
const userService = require('../services/userService');
const fallbackReliabilityService = require('../services/fallbackReliabilityService');
const crossDomainMappingService = require('../services/crossDomainMappingService');
const bandit = require('../services/banditDecisionService');

const CONTENT_TIMEOUT_MS = 4500;

function toNumber(value, fallback = null) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const getRecommendations = asyncHandler(async (req, res) => {
  const user = await userService.getUserOrThrow(req.auth.userId);
  const contextType = String(req.query.contextType || req.body?.contextType || 'daily').trim();
  let data;
  try {
    data = await withTimeout(
      contentRecommendationService.getUnifiedRecommendations(user, {
        contextType,
        activityType: req.query.activityType || req.body?.activityType,
        etaMinutes: toNumber(req.query.etaMinutes || req.body?.etaMinutes, null),
        durationMinutes: toNumber(req.query.durationMinutes || req.body?.durationMinutes, null),
        sessionMinutes: toNumber(req.query.sessionMinutes || req.body?.sessionMinutes, null),
        intensity: req.query.intensity || req.body?.intensity,
        sessionClass: req.query.sessionClass || req.body?.sessionClass,
        sessionIntent: crossDomainMappingService.normalizeSessionIntent({
          foodPreference: req.query.foodPreference || req.body?.foodPreference,
          musicPreference: req.query.musicPreference || req.body?.musicPreference,
          preferenceNote: req.query.preferenceNote || req.body?.preferenceNote,
        }),
        movieLimit: 8,
        songLimit: 8,
        candidatePoolSize: 220,
        deferImpressions: true,
      }),
      CONTENT_TIMEOUT_MS,
      'content-timeout'
    );
  } catch (_error) {
    if (_error.code === 'INVALID_POLICY_STATE') throw _error;
    data = await fallbackReliabilityService.getContentFallback(req.auth.userId, contextType);
    const unavailable = _error.message === 'content-timeout' ||
      ['PROVIDER_UNAVAILABLE', 'ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND'].includes(_error.code);
    data.availability = { movies: unavailable ? 'unavailable' : 'failed', songs: unavailable ? 'unavailable' : 'failed' };
  }

  // Persist only the final response, including timeout fallbacks, before returning IDs.
  for (const key of ['movies', 'songs']) {
    await bandit.logImpressions(req.auth.userId, 'media', data[key] || [], {
      contextType: data.contexts?.[key] || contextType,
      fallback: data.fallbackUsed === true || data.fallbackUsed?.[key] === true,
    });
  }

  return sendSuccess(res, data, 'Content recommendations generated');
});

const logFeedback = asyncHandler(async (req, res) => {
  const itemId = String(req.body?.itemId || '').trim();
  const contextType = String(req.body?.contextType || '').trim();
  const action = String(req.body?.action || '').trim();

  if (!itemId || !contextType || !action) {
    throw new AppError('itemId, contextType, and action are required', 400, 'VALIDATION_ERROR');
  }
  if (!['selected', 'helpful', 'save', 'not_interested'].includes(action)) {
    throw new AppError('action must be selected, helpful, save, or not_interested', 400, 'VALIDATION_ERROR');
  }

  const data = await contentRecommendationService.recordContentFeedback(req.auth.userId, {
    recommendationEventId: req.body?.recommendationEventId,
    contentType: req.body?.contentType,
    itemId,
    title: req.body?.title,
    contextType,
    action,
    score: req.body?.score,
    confidence: req.body?.confidence,
    reason: req.body?.reason,
    features: req.body?.features,
    artist: req.body?.artist,
    genre: req.body?.genre,
    mood: req.body?.mood,
    energy: req.body?.energy,
    tempo: req.body?.tempo,
    durationSeconds: req.body?.durationSeconds,
    tags: req.body?.tags,
    activityType: req.body?.activityType,
    intensity: req.body?.intensity,
    durationMinutes: req.body?.durationMinutes,
    sessionClass: req.body?.sessionClass,
  });

  return sendSuccess(res, data, 'Content feedback recorded');
});

const saveForLater = asyncHandler(async (req, res) => {
  const itemId = String(req.body?.itemId || req.body?.id || '').trim();
  const title = String(req.body?.title || '').trim();

  if (!itemId || !title) {
    throw new AppError('itemId and title are required', 400, 'VALIDATION_ERROR');
  }

  const data = await contentRecommendationService.saveContentForLater(req.auth.userId, {
    recommendationEventId: req.body?.recommendationEventId,
    itemId,
    title,
    contentType: req.body?.contentType,
    artist: req.body?.artist,
    genre: req.body?.genre,
    mood: req.body?.mood,
    reason: req.body?.reason,
    confidence: req.body?.confidence,
    confidencePct: req.body?.confidencePct,
    sourceUrl: req.body?.sourceUrl,
    contextType: req.body?.contextType,
    features: req.body?.features,
    energy: req.body?.energy,
    tempo: req.body?.tempo,
    durationSeconds: req.body?.durationSeconds,
    tags: req.body?.tags,
    activityType: req.body?.activityType,
    intensity: req.body?.intensity,
    durationMinutes: req.body?.durationMinutes,
    sessionClass: req.body?.sessionClass,
    imageUrl: req.body?.imageUrl,
  });

  return sendSuccess(res, data, 'Content saved for later');
});

const getSaved = asyncHandler(async (req, res) => {
  const data = await contentRecommendationService.getSavedContent(req.auth.userId, {
    limit: toNumber(req.query.limit, 30),
    contentType: req.query.contentType,
  });
  return sendSuccess(res, data, 'Saved content retrieved');
});

module.exports = {
  getRecommendations,
  logFeedback,
  saveForLater,
  getSaved,
};
