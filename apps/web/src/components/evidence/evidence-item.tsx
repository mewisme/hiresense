import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Item, ItemContent, ItemTitle } from '@hiresense/ui/components/item';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@hiresense/ui/components/collapsible';
import { Badge } from '@/components/reui/badge';

export type EvidenceTone = 'success' | 'warning' | 'destructive' | 'info';

export interface EvidenceQuote {
  text: string;
  /** e.g. "Trang 2" / "Page 2" — already localized by the caller. */
  source?: string;
}

/**
 * The product's one signature element: a requirement, the CV quotes that
 * support it (left insight rule), and a one-line conclusion. Never shows scores.
 * `quotesLabel` hides the quotes behind a disclosure button; `badges` sit beside the
 * verdict (e.g. required/preferred). `children` renders in a collapsible "more" area;
 * pass `moreLabel` with it.
 */
export function EvidenceItem({
  requirement,
  quotes,
  verdict,
  verdictTone,
  children,
  moreLabel,
  quotesLabel,
  badges,
}: {
  requirement: string;
  quotes: EvidenceQuote[];
  verdict: string;
  verdictTone: EvidenceTone;
  children?: ReactNode;
  moreLabel?: string;
  quotesLabel?: string;
  badges?: ReactNode;
}) {
  const quoteBlocks =
    quotes.length > 0 ? (
      <div className="flex flex-col gap-2">
        {quotes.map((quote, index) => (
          <blockquote
            key={`${index}-${quote.text.slice(0, 24)}`}
            className="flex flex-col gap-0.5 border-l-2 border-insight bg-insight-soft py-1 pl-3 text-sm"
          >
            <span className="wrap-break-word">{quote.text}</span>
            {quote.source ? (
              <cite className="text-xs not-italic text-muted-foreground">{quote.source}</cite>
            ) : null}
          </blockquote>
        ))}
      </div>
    ) : null;
  return (
    <Item variant="outline" className="flex-col items-stretch gap-3">
      <ItemContent>
        <ItemTitle className="whitespace-normal">{requirement}</ItemTitle>
      </ItemContent>
      {quoteBlocks && !quotesLabel ? quoteBlocks : null}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant={`${verdictTone}-light`}>{verdict}</Badge>
        {badges}
      </div>
      {quoteBlocks && quotesLabel ? (
        <Collapsible>
          <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground">
            {quotesLabel}
            <ChevronDown className="size-3.5" aria-hidden="true" />
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">{quoteBlocks}</CollapsibleContent>
        </Collapsible>
      ) : null}
      {children ? (
        <Collapsible>
          <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground">
            {moreLabel}
            <ChevronDown className="size-3.5" aria-hidden="true" />
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2 text-sm">{children}</CollapsibleContent>
        </Collapsible>
      ) : null}
    </Item>
  );
}

export function EvidenceList({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-3">{children}</div>;
}
