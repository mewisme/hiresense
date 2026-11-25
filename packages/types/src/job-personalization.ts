export interface JobPersonalizationPreferences {
  available: boolean;
  activityLearningEnabled: boolean;
  historyResetAt: string | null;
}

export type JobPersonalizationReason =
  | { code: 'SKILLS'; matchedSkillCount: number }
  | {
      code:
        | 'ROLE'
        | 'LOCATION'
        | 'EXPERIENCE'
        | 'SEARCH_INTEREST'
        | 'SAVED_INTEREST'
        | 'APPLIED_INTEREST';
    };

export interface JobPersonalizationMeta {
  status: 'APPLIED' | 'NO_PROFILE' | 'NO_SIGNALS';
  activityLearningEnabled: boolean;
  pendingCvCount: number;
}

export interface JobPersonalizationDetails {
  reasons: JobPersonalizationReason[];
}
