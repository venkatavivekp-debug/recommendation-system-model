const env = require('../config/env');
const { getFallbackDashboardData } = require('../utils/fallbackData');

function isFallbackModeEnabled() {
  return Boolean(env.fallbackMode);
}

function getDashboardFallback() {
  return getFallbackDashboardData();
}

async function getContentFallback() {
  return {
    movies: [],
    songs: [],
    availability: { movies: 'unavailable', songs: 'unavailable' },
    fallbackUsed: true,
    generatedAt: new Date().toISOString(),
  };
}

function getRecommendationFallback(domain = 'food') {
  if (String(domain).toLowerCase() === 'content') {
    return {
      movies: [],
      songs: [],
      availability: { movies: 'unavailable', songs: 'unavailable' },
      fallbackUsed: true,
    };
  }
  return {
    recommendations: [],
    availability: 'unavailable',
    message: 'Recommendation service unavailable.',
    domain,
  };
}

module.exports = {
  isFallbackModeEnabled,
  getDashboardFallback,
  getContentFallback,
  getRecommendationFallback,
};
