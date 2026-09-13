'use client';

import { RefreshCw, Sparkles } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Separator } from '@hiresense/ui/components/separator';
import { Spinner } from '@hiresense/ui/components/spinner';
import type { JobIntelligenceRun } from './types';

export function JobIntelligencePanel({
  run,
  analyzing,
  dirty,
  onAnalyze,
  onRerun,
  onApply,
}: {
  run: JobIntelligenceRun | null;
  analyzing: boolean;
  dirty: boolean;
  onAnalyze: () => void;
  onRerun: () => void;
  onApply: () => void;
}) {
  const output = run?.output ?? null;
  const inFlight = run != null && ['PENDING', 'PROCESSING'].includes(run.status);
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>Job Intelligence</CardTitle>
              {run ? <Badge variant="outline">{run.status}</Badge> : null}
              {run?.stale ? <Badge variant="destructive">Stale</Badge> : null}
              {run?.reused ? <Badge variant="secondary">Reused</Badge> : null}
            </div>
            <CardDescription className="mt-1">
              AI suggestions are evidence-backed review aids. They do not change the job until you
              apply them to the form and save the draft.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {run ? (
              <Button
                type="button"
                variant="outline"
                disabled={analyzing || dirty || inFlight}
                onClick={onRerun}
              >
                {analyzing || inFlight ? <Spinner /> : <RefreshCw />}
                {inFlight ? 'Processing' : 'Rerun'}
              </Button>
            ) : (
              <Button type="button" disabled={analyzing || dirty} onClick={onAnalyze}>
                {analyzing ? <Spinner /> : <Sparkles />}
                Analyze saved version
              </Button>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {dirty ? (
          <Alert>
            <AlertTitle>Save changes before analysis</AlertTitle>
            <AlertDescription>
              Job Intelligence analyzes the persisted JobVersion, not unsaved browser state.
            </AlertDescription>
          </Alert>
        ) : null}
        {run?.stale ? (
          <Alert>
            <AlertTitle>Analysis is stale</AlertTitle>
            <AlertDescription>
              The source text, canonical skill dictionary, or active parser changed after this run.
              Rerun before relying on the suggestions.
            </AlertDescription>
          </Alert>
        ) : null}
        {run?.status === 'FAILED' ? (
          <Alert variant="destructive">
            <AlertTitle>{run.errorCode ?? 'Analysis failed'}</AlertTitle>
            <AlertDescription>
              {run.errorMessage ?? 'Job Intelligence could not complete.'}
            </AlertDescription>
          </Alert>
        ) : null}
        {!run ? (
          <p className="text-sm text-muted-foreground">
            No analysis has been run for this saved job version.
          </p>
        ) : null}
        {run && !output && run.status !== 'FAILED' ? (
          <p className="text-sm text-muted-foreground">Analysis is {run.status.toLowerCase()}.</p>
        ) : null}
        {run && output ? (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>
                {run.pipeline.code}@{run.pipeline.semanticVersion}
              </span>
              <span>Language: {output.detectedLanguage ?? 'unknown'}</span>
              <span>{output.skills.length} skill suggestions</span>
            </div>
            {output.skills.length > 0 ? (
              <div className="space-y-3">
                <div className="text-sm font-medium">Skill suggestions</div>
                <div className="grid gap-2 lg:grid-cols-2">
                  {output.skills.map((skill) => (
                    <div
                      key={`${skill.skillId}-${skill.evidence.text}`}
                      className="rounded-lg border p-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{skill.matchedText}</span>
                        <Badge variant={skill.priority === 'REQUIRED' ? 'secondary' : 'outline'}>
                          {skill.priority.toLowerCase()}
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          {Math.round(skill.confidence * 100)}%
                        </span>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-muted-foreground">
                        {skill.evidence.sourceField}: {skill.evidence.text}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            <Separator />
            <div className="grid gap-4 md:grid-cols-2">
              <SuggestionBlock
                title="Experience"
                value={
                  output.experience
                    ? `${output.experience.minMonths} months${output.experience.maxMonths == null ? '+' : ` - ${output.experience.maxMonths} months`}`
                    : 'No structured suggestion'
                }
                evidence={output.experience?.evidence.text}
              />
              <SuggestionBlock
                title="Education"
                value={output.education?.minimumDegree ?? 'No structured suggestion'}
                evidence={output.education?.evidence.text}
              />
            </div>
            {output.textRequirements.length > 0 ? (
              <>
                <Separator />
                <div className="space-y-3">
                  <div>
                    <div className="text-sm font-medium">Preserved text evidence</div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Unknown/domain text is intentionally preserved for recruiter review instead of
                      being discarded.
                    </p>
                  </div>
                  <div className="space-y-2">
                    {output.textRequirements.map((item, index) => (
                      <div key={`${item.kind}-${index}`} className="rounded-lg border px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="outline">{item.kind.toLowerCase()}</Badge>
                          <Badge variant="secondary">{item.priority.toLowerCase()}</Badge>
                          <span className="text-xs text-muted-foreground">
                            {item.evidence.sourceField}
                          </span>
                        </div>
                        <p className="mt-2 text-sm">{item.text}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : null}
            {output.warnings.length > 0 ? (
              <Alert>
                <AlertTitle>Parser warnings</AlertTitle>
                <AlertDescription>{output.warnings.join(', ')}</AlertDescription>
              </Alert>
            ) : null}
            <div className="flex justify-end">
              <Button type="button" variant="outline" disabled={run.stale} onClick={onApply}>
                Apply structured suggestions to draft form
              </Button>
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

function SuggestionBlock({
  title,
  value,
  evidence,
}: {
  title: string;
  value: string;
  evidence?: string;
}) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-xs font-medium text-muted-foreground">{title}</div>
      <div className="mt-1 text-sm font-medium">{value}</div>
      {evidence ? <p className="mt-2 text-xs leading-5 text-muted-foreground">{evidence}</p> : null}
    </div>
  );
}
