'use client';

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@hiresense/ui/components/chart';

export function MatchScoreBandsChart({ data }: { data: { label: string; count: number }[] }) {
  return (
    <ChartContainer config={{ count: { label: 'Count', color: 'var(--chart-1)' } }}>
      <BarChart data={data} layout="vertical">
        <CartesianGrid horizontal={false} />
        <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} width={64} />
        <XAxis type="number" allowDecimals={false} />
        <ChartTooltip content={<ChartTooltipContent />} />
        <Bar dataKey="count" fill="var(--chart-1)" radius={4} />
      </BarChart>
    </ChartContainer>
  );
}
