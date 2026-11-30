export function getFallbackDashboard() {
  // Without an authenticated response, neither user activity nor dietary eligibility is known.
  return {
    summary: {},
    today: {},
    recommendations: { food: [], movies: [], songs: [] },
    recommendedForRemainingDay: {
      message: 'Live recommendations are unavailable. Try refreshing when the service recovers.',
      restaurantOptions: [], mealBuilder: [], recipes: [],
    },
    contentRecommendations: {
      whileEating: { recommendations: [] },
      walkingMusic: { recommendations: [] },
      workoutMusic: { recommendations: [] },
    },
    contentFeed: { movies: [], songs: [] },
    aiInsights: {
      bestNextAction: 'Live guidance is unavailable.',
      whyThisWasRecommended: 'No personalized recommendation was generated.',
      behaviorInsight: 'Activity history is unavailable.',
      anomalyInsight: 'Activity checks are unavailable.',
      confidencePct: null,
    },
    modelPerformance: { current: null, recommendationModel: null, trend: [] },
    modelAnalysis: {
      behaviorDriftScore: null, behaviorNotes: [], anomalyCount: null, anomalyTopMessage: null,
      accuracyTrend: [], featureImportanceTrend: [], acceptanceTrend: null,
    },
    calendarSnapshot: { recentDays: [], upcoming: [] },
  }
}

export function getFallbackContentFeed() {
  return { movies: [], songs: [] }
}
