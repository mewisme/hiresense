'use client';

import { PolarAngleAxis, RadialBar, RadialBarChart } from 'recharts';
import { ChartContainer } from '@hiresense/ui/components/chart';

export function ScoreGauge({ score, label }: { score: number; label: string }) {
  const value = Math.max(0, Math.min(100, score));
  const color =
    value >= 75 ? 'var(--success)' : value >= 50 ? 'var(--warning)' : 'var(--destructive)';
  return (
    <div className="relative mx-auto size-44 shrink-0">
      <ChartContainer config={{ score: { label, color } }} className="size-full">
        <RadialBarChart
          data={[{ name: 'score', value, fill: color }]}
          startAngle={90}
          endAngle={-270}
          innerRadius="78%"
          outerRadius="100%"
          barSize={14}
        >
          <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
          <RadialBar dataKey="value" background={{ fill: 'var(--muted)' }} cornerRadius={8} />
        </RadialBarChart>
      </ChartContainer>
    </div>
  );
}
