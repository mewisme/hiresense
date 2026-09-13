import type { ApplicationMatchRunResponse } from '@hiresense/types';
import { BrainCircuit, BriefcaseBusiness, FileText, Info, Play } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@hiresense/ui/components/empty';
import { Progress } from '@hiresense/ui/components/progress';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@hiresense/ui/components/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@hiresense/ui/components/tooltip';
import { StatusBadge } from '@/components/page/status-badge';

interface MatchResultPanelProps {
  result: ApplicationMatchRunResponse;
  audience: 'candidate' | 'recruiter';
}

const componentLabels: Record<string, string> = {
  SKILL: 'Skills',
  SKILL_EXACT: 'Exact skills',
  SKILL_SEMANTIC: 'Semantic skills',
  EXPERIENCE: 'Experience',
  EDUCATION: 'Education',
};

function formatScore(value: number | null) {
  return value == null ? '—' : value.toFixed(1);
}
function formatDate(value: string | null) {
  return value
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(value),
      )
    : '—';
}

type MatchComponent = ApplicationMatchRunResponse['components'][number];
type MatchSkill = ApplicationMatchRunResponse['skills'][number];

function ComponentExplanation({ component }: { component: MatchComponent }) {
  const explanation = component.explanation;
  if (component.rawScore == null)
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        {explanation.status === 'NOT_APPLICABLE'
          ? 'Not applicable for this CV; its weight is redistributed across scored components.'
          : 'Not enough structured evidence to score this component; it is not treated as zero.'}
      </p>
    );
  if (explanation.semantic)
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        {explanation.semantic.matchedCount} matched · {explanation.semantic.partialCount} partial ·{' '}
        {explanation.semantic.unknownCount} unknown from {explanation.semantic.evaluatedCount}{' '}
        semantic checks
      </p>
    );
  if (explanation.experience)
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        {explanation.experience.knownExperienceMonths == null
          ? 'Experience duration could not be quantified.'
          : `${explanation.experience.knownExperienceMonths} mo unique experience${explanation.experience.requiredMinMonths == null ? '' : ` · ${explanation.experience.requiredMinMonths} mo required`}`}
      </p>
    );
  if (explanation.education)
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        {explanation.education.highestDegree ?? 'Degree not normalized'}
        {explanation.education.requiredMinDegree
          ? ` · ${explanation.education.requiredMinDegree} required`
          : ''}
      </p>
    );
  return null;
}

function SkillEvidence({
  skill,
  audience,
}: {
  skill: MatchSkill;
  audience: 'candidate' | 'recruiter';
}) {
  if (skill.evidenceText)
    return (
      <>
        {skill.resumeSkill ? (
          <span className="font-medium text-foreground">{skill.resumeSkill.name} — </span>
        ) : null}
        <span>{skill.evidenceText}</span>
      </>
    );
  if (skill.status === 'UNKNOWN')
    return audience === 'recruiter'
      ? 'No compatible structured CV evidence was available; review the source CV manually.'
      : 'The submitted CV did not provide enough structured evidence to evaluate this requirement.';
  if (skill.status === 'MISSING')
    return audience === 'recruiter'
      ? 'No matching evidence met the configured threshold. This is a review signal, not proof that the candidate lacks the capability.'
      : 'No matching evidence in the submitted CV met the analysis threshold.';
  return 'No supporting evidence text was recorded for this requirement.';
}

export function MatchResultPanel({ result, audience }: MatchResultPanelProps) {
  const matched = result.skills.filter((skill) => skill.status === 'MATCHED').length;
  const partial = result.skills.filter((skill) => skill.status === 'PARTIAL').length;
  const unknown = result.skills.filter((skill) => skill.status === 'UNKNOWN').length;
  const missing = result.skills.filter((skill) => skill.status === 'MISSING').length;
  const isHybrid = result.explainability.kind === 'HYBRID';

  return (
    <section className="space-y-6">
      <div className="grid gap-4 xl:grid-cols-[260px_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardDescription>Overall match</CardDescription>
            <CardTitle className="flex items-end gap-1 text-5xl tabular-nums">
              {formatScore(result.overallScore)}
              <span className="pb-1 text-sm font-normal text-muted-foreground">/100</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Alert>
              <Info />
              <AlertTitle>
                {audience === 'recruiter' ? 'Review signal only' : 'How to read this score'}
              </AlertTitle>
              <AlertDescription>
                {audience === 'recruiter'
                  ? 'This is a decision-support fit score, not a hiring probability. Review the requirement evidence before making a decision.'
                  : 'This score summarizes evidence from the submitted CV against structured job requirements. It is not a hiring decision or probability.'}
              </AlertDescription>
            </Alert>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Score breakdown</CardTitle>
            <CardDescription>
              {isHybrid
                ? 'Deterministic constraints and semantic fallback evidence with effective weights.'
                : 'Deterministic V1 components and their configured contribution.'}
            </CardDescription>
            <CardAction>
              <div className="flex flex-wrap items-center gap-2">
                {audience === 'recruiter' && result.explainability.semanticModel ? (
                  <Tooltip>
                    <TooltipTrigger render={<Badge variant="secondary" className="cursor-help" />}>
                      {result.explainability.semanticModel.model.replace(/^.*\//, '')} ·{' '}
                      {result.explainability.semanticModel.outputDimension}d
                    </TooltipTrigger>
                    <TooltipContent>
                      {result.explainability.semanticModel.provider} · revision{' '}
                      {result.explainability.semanticModel.revision.slice(0, 12)}
                    </TooltipContent>
                  </Tooltip>
                ) : null}
                <Badge variant="outline">
                  {result.pipeline.code} · v{result.pipeline.semanticVersion}
                </Badge>
              </div>
            </CardAction>
          </CardHeader>
          <CardContent className="grid gap-4 lg:grid-cols-2 xl:grid-cols-4">
            {result.components.map((component) => (
              <div key={component.id} className="rounded-lg border p-4">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <span className="text-sm font-medium">
                    {componentLabels[component.code] ?? component.code}
                  </span>
                  <span className="text-sm font-semibold tabular-nums">
                    {formatScore(component.rawScore)}
                  </span>
                </div>
                <Progress
                  value={
                    component.rawScore == null ? 0 : Math.max(0, Math.min(100, component.rawScore))
                  }
                />
                <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    Weight {(component.weight * 100).toFixed(0)}%
                    {component.explanation.configuredWeight != null &&
                    Math.abs(component.explanation.configuredWeight - component.weight) > 0.0001
                      ? ` of ${(component.explanation.configuredWeight * 100).toFixed(0)}% configured`
                      : ''}
                  </span>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span className="cursor-help underline decoration-dotted underline-offset-4" />
                      }
                    >
                      Contribution {formatScore(component.weightedScore)}
                    </TooltipTrigger>
                    <TooltipContent>Weighted contribution to the overall score</TooltipContent>
                  </Tooltip>
                </div>
                <ComponentExplanation component={component} />
              </div>
            ))}
            {result.components.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No component breakdown was recorded for this run.
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {result.explainability.warnings.length > 0 ? (
        <Alert>
          <Info />
          <AlertTitle>Some evidence could not be scored</AlertTitle>
          <AlertDescription>
            {audience === 'recruiter'
              ? 'Review the unavailable components and CV evidence manually; missing structured data is not treated as a zero score.'
              : 'Some information in the submitted CV could not be evaluated. Missing structured evidence is not treated as proof that a qualification is absent.'}
          </AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Requirement evidence</CardTitle>
          <CardDescription>
            Canonical job skills compared with normalized evidence from the submitted resume.
          </CardDescription>
          <div className="mt-2 flex flex-wrap gap-2">
            <StatusBadge status="MATCHED" label={`${matched} matched`} />
            <StatusBadge status="PARTIAL" label={`${partial} partial`} />
            {unknown > 0 ? <StatusBadge status="UNKNOWN" label={`${unknown} unknown`} /> : null}
            <StatusBadge status="MISSING" label={`${missing} missing`} />
          </div>
        </CardHeader>
        <CardContent>
          {result.skills.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No skill requirements were recorded for this analysis.
            </p>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Requirement</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Priority</TableHead>
                    <TableHead>CV evidence</TableHead>
                    <TableHead className="text-right">Metadata</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.skills.map((skill) => (
                    <TableRow key={skill.id}>
                      <TableCell className="font-medium">
                        <div>{skill.requirement.name}</div>
                        <Badge variant="outline" className="mt-1 text-[10px]">
                          {skill.signal === 'SEMANTIC' ? 'Semantic evidence' : 'Exact evidence'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={skill.status} label={skill.status.toLowerCase()} />
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">
                          {skill.requirement.isRequired ? 'Required' : 'Preferred'}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-lg whitespace-normal text-muted-foreground">
                        <SkillEvidence skill={skill} audience={audience} />
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        {skill.requirement.minExperienceMonths != null
                          ? `${skill.requirement.minExperienceMonths} mo min`
                          : '—'}
                        {skill.similarityScore != null
                          ? ` · ${(skill.similarityScore * 100).toFixed(0)}% similarity`
                          : ''}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {result.resumeParseRun.intelligence ? (
        <Card>
          <CardHeader>
            <CardTitle>Resume intelligence</CardTitle>
            <CardDescription>
              Structured evidence extracted from the submitted resume. Employment overlap is counted
              once in the unique total.
            </CardDescription>
            <CardAction>
              <Badge variant="outline">Parser V2</Badge>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-3 md:grid-cols-3">
              <div className="rounded-lg border p-4">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <BriefcaseBusiness className="size-4" />
                  Unique experience
                </div>
                <p className="mt-2 text-2xl font-semibold tabular-nums">
                  {result.resumeParseRun.intelligence.experienceSummary.uniqueMonths} mo
                </p>
              </div>
              <div className="rounded-lg border p-4">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <FileText className="size-4" />
                  Parsed sections
                </div>
                <p className="mt-2 text-2xl font-semibold tabular-nums">
                  {result.resumeParseRun.intelligence.sections.length}
                </p>
              </div>
              <div className="rounded-lg border p-4">
                <div className="text-sm text-muted-foreground">Employment entries</div>
                <p className="mt-2 text-2xl font-semibold tabular-nums">
                  {result.resumeParseRun.intelligence.experiences.length}
                </p>
              </div>
            </div>
            {result.resumeParseRun.intelligence.experiences.length > 0 ? (
              <div className="space-y-3">
                {result.resumeParseRun.intelligence.experiences.map((experience) => (
                  <div
                    key={`${experience.ordinal}-${experience.rawDateRange}`}
                    className="rounded-lg border p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">
                          {experience.jobTitle ?? 'Role not identified'}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {experience.companyName ?? 'Company not identified'} ·{' '}
                          {experience.rawDateRange}
                        </p>
                      </div>
                      <Badge variant="secondary">{experience.experienceMonths} mo</Badge>
                    </div>
                    {experience.responsibilities.length > 0 ? (
                      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                        {experience.responsibilities.slice(0, 5).map((responsibility) => (
                          <li key={responsibility}>{responsibility}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        <Card size="sm">
          <CardHeader>
            <CardDescription>Run status</CardDescription>
            <CardTitle>
              <StatusBadge status={result.status} />
            </CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Completed</CardDescription>
            <CardTitle>{formatDate(result.completedAt)}</CardTitle>
          </CardHeader>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Resume language</CardDescription>
            <CardTitle>{result.resumeParseRun.detectedLanguage ?? 'Not detected'}</CardTitle>
          </CardHeader>
        </Card>
      </div>
    </section>
  );
}

export function MatchResultLoading() {
  return (
    <div className="space-y-6" aria-label="Loading analysis result">
      <div className="grid gap-4 xl:grid-cols-[260px_1fr]">
        <Skeleton className="h-56" />
        <Skeleton className="h-56" />
      </div>
      <Skeleton className="h-80" />
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
      </div>
    </div>
  );
}

export function MatchResultEmpty({
  recruiter = false,
  onRun,
}: {
  recruiter?: boolean;
  onRun?: () => void;
}) {
  return (
    <Empty className="min-h-72 border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <BrainCircuit />
        </EmptyMedia>
        <EmptyTitle>No analysis result yet</EmptyTitle>
        <EmptyDescription>
          {recruiter
            ? 'Run the evidence-backed analysis to create a versioned score, component breakdown, and requirement evidence. Matching does not run automatically on apply.'
            : 'Your fit analysis appears here after a recruiter runs the evidence-backed matching workflow.'}
        </EmptyDescription>
      </EmptyHeader>
      {recruiter && onRun ? (
        <EmptyContent>
          <Button onClick={onRun}>
            <Play />
            Run analysis
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}

export function MatchResultError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>Unable to load analysis</AlertTitle>
      <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <span>{message}</span>
        {onRetry ? (
          <Button variant="outline" size="sm" className="w-full sm:w-auto" onClick={onRetry}>
            Try again
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
