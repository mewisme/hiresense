import type { ApplicationMatchRunResponse, MatchComponentExplanation } from '@hiresense/types';

export type BusinessMatchGroupCode = 'SKILL' | 'EXPERIENCE' | 'EDUCATION';

/** One persisted component that feeds a business-level group (e.g. SKILL_EXACT + SKILL_SEMANTIC). */
export type BusinessMatchPart = {
  code: string;
  score: number | null;
  /** Configured weight as a 0..1 fraction (null on legacy runs that did not record it). */
  configuredWeight: number | null;
  /** Weight actually used in the overall score as a 0..1 fraction. */
  effectiveWeight: number;
  status: string | null;
  explanation: MatchComponentExplanation;
};

export type BusinessMatchGroup = {
  code: BusinessMatchGroupCode;
  score: number | null;
  weight: number;
  weightedScore: number | null;
  /** Configured weight of the whole group as a 0..1 fraction (null when unknown). */
  configuredWeight: number | null;
  hasUnassessed: boolean;
  /** Every part is NOT_APPLICABLE: nothing to assess for this job, no score is produced (v3 runs). */
  notApplicable: boolean;
  /**
   * The job has no requirement for this group. Covers `notApplicable` and legacy (v2) runs that
   * stored NOT_REQUIRED / zero skill requirements together with a default score of 100.
   */
  notRequired: boolean;
  /** Legacy run: the default 100 of a not-required group was counted in the overall score. */
  legacyDefaultScoreCounted: boolean;
  excludedFromTotal: boolean;
  explanation: MatchComponentExplanation | null;
  parts: BusinessMatchPart[];
};

type Component = ApplicationMatchRunResponse['components'][number];

export interface GroupMatchComponentsOptions {
  /** Number of job skill requirements evaluated by this run (skill rows in the response). */
  skillRequirementCount?: number;
}

const SKILL_COMPONENT_CODES: Record<string, true> = {
  SKILL: true,
  SKILL_EXACT: true,
  SKILL_SEMANTIC: true,
};
function emptyGroup(code: BusinessMatchGroupCode): BusinessMatchGroup {
  return {
    code,
    score: null,
    weight: 0,
    weightedScore: null,
    configuredWeight: null,
    hasUnassessed: false,
    notApplicable: false,
    notRequired: false,
    legacyDefaultScoreCounted: false,
    excludedFromTotal: false,
    explanation: null,
    parts: [],
  };
}

export function groupMatchComponents(
  components: readonly Component[],
  options: GroupMatchComponentsOptions = {},
): { groups: BusinessMatchGroup[]; hasUnmappedComponents: boolean } {
  const skillMembers: Component[] = [];
  const experienceMembers: Component[] = [];
  const educationMembers: Component[] = [];
  let hasUnmappedComponents = false;

  for (const component of components) {
    if (SKILL_COMPONENT_CODES[component.code] != null) skillMembers.push(component);
    else if (component.code === 'EXPERIENCE') experienceMembers.push(component);
    else if (component.code === 'EDUCATION') educationMembers.push(component);
    else hasUnmappedComponents = true;
  }

  const skill = emptyGroup('SKILL');
  const skillContributing = skillMembers.filter(
    (member) => member.rawScore !== null && member.weightedScore !== null && member.weight > 0,
  );
  const skillWeight = skillContributing.reduce((sum, member) => sum + member.weight, 0);
  const skillWeightedScore = skillContributing.reduce(
    (sum, member) => sum + (member.weightedScore as number),
    0,
  );
  skill.weight = skillWeight;
  skill.weightedScore = skillWeightedScore;
  if (skillContributing.length === 1) {
    skill.score = skillContributing[0]?.rawScore ?? null;
  } else if (skillContributing.length > 1 && skillWeight > 0) {
    skill.score = skillWeightedScore / skillWeight;
  } else {
    skill.score = null;
    skill.weight = skillContributing.length > 0 ? skillWeight : 0;
    skill.weightedScore = skillContributing.length > 0 ? skillWeightedScore : null;
  }

  function fillDerived(
    group: BusinessMatchGroup,
    members: readonly Component[],
    legacyNoRequirement: boolean,
  ): void {
    group.parts = members.map((member) => ({
      code: member.code,
      score: member.rawScore,
      configuredWeight: member.explanation?.configuredWeight ?? null,
      effectiveWeight: member.explanation?.effectiveWeight ?? member.weight,
      status: member.explanation?.status ?? null,
      explanation: member.explanation,
    }));
    group.configuredWeight =
      members.every((member) => member.explanation?.configuredWeight != null) && members.length > 0
        ? members.reduce((sum, member) => sum + (member.explanation.configuredWeight as number), 0)
        : null;
    group.hasUnassessed = members.some(
      (member) => member.rawScore === null && member.explanation?.status !== 'NOT_APPLICABLE',
    );
    group.notApplicable =
      members.length > 0 &&
      members.every((member) => member.explanation?.status === 'NOT_APPLICABLE');
    group.excludedFromTotal =
      members.some((member) => member.rawScore !== null) &&
      members.every((member) => member.weight === 0);
    const legacyNotRequired =
      members.length > 0 &&
      (members.every((member) => member.explanation?.status === 'NOT_REQUIRED') ||
        legacyNoRequirement);
    group.notRequired = group.notApplicable || legacyNotRequired;
    group.legacyDefaultScoreCounted =
      !group.notApplicable && legacyNotRequired && group.score !== null && group.weight > 0;
  }

  const experience = emptyGroup('EXPERIENCE');
  const experienceComponent = experienceMembers[0];
  if (experienceComponent) {
    experience.score = experienceComponent.rawScore;
    experience.weight = experienceComponent.weight;
    experience.weightedScore = experienceComponent.weightedScore;
    experience.explanation = experienceComponent.explanation;
  }
  fillDerived(experience, experienceMembers, false);

  const education = emptyGroup('EDUCATION');
  const educationComponent = educationMembers[0];
  if (educationComponent) {
    education.score = educationComponent.rawScore;
    education.weight = educationComponent.weight;
    education.weightedScore = educationComponent.weightedScore;
    education.explanation = educationComponent.explanation;
  }
  fillDerived(education, educationMembers, false);

  // Legacy (v2) runs scored a job without skill requirements as 100 and recorded no marker.
  fillDerived(skill, skillMembers, options.skillRequirementCount === 0);
  skill.explanation = null;

  const groups: BusinessMatchGroup[] = [skill, experience, education];
  return { groups, hasUnmappedComponents };
}
