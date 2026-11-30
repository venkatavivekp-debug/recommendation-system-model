function getFallbackDashboardData() {
  // Failed reads provide no basis for activity totals, dietary eligibility, or Fit.
  return {
    fallbackUsed: true,
    availability: 'unavailable',
    summary: {},
    today: {},
    recommendations: { food: [], movies: [], songs: [] },
    recommendedForRemainingDay: {
      message: 'Live recommendations are unavailable. Try again when the service recovers.',
      restaurantOptions: [],
      mealBuilder: [],
      recipes: [],
    },
    contentRecommendations: {
      whileEating: { recommendations: [] },
      walkingMusic: { recommendations: [] },
      workoutMusic: { recommendations: [] },
    },
    aiInsights: {
      bestNextAction: 'Live guidance is unavailable.',
      whyThisWasRecommended: 'No personalized recommendation was generated.',
      behaviorInsight: 'Activity history is unavailable.',
      anomalyInsight: 'Activity checks are unavailable.',
      confidencePct: null,
    },
  };
}

function getGenericFallbackData(path = '') {
  return String(path).includes('/api/dashboard')
    ? getFallbackDashboardData()
    : { availability: 'unavailable', message: 'Service unavailable', items: [] };
}

module.exports = { getFallbackDashboardData, getGenericFallbackData };
