import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

const badgeVariants = cva(
  'group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-border bg-muted/50 px-2 py-0.5 text-xs font-medium tracking-tight text-foreground whitespace-nowrap transition-colors focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/25 [&>svg]:pointer-events-none [&>svg]:size-3!',
  {
    variants: {
      variant: {
        default: 'border-primary/15 bg-primary-soft text-primary [a]:hover:bg-primary-soft/70',
        secondary: 'border-border/60 bg-muted/60 text-foreground [a]:hover:bg-muted/80',
        destructive:
          'border-destructive/20 bg-destructive/10 text-destructive [a]:hover:bg-destructive/20',
        outline: 'border-border bg-card text-foreground [a]:hover:bg-muted',
        ghost: 'border-transparent hover:bg-muted text-muted-foreground hover:text-foreground',
        link: 'border-transparent text-primary underline-offset-4 hover:underline',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

function Badge({
  className,
  variant = 'default',
  render,
  ...props
}: useRender.ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return useRender({
    defaultTagName: 'span',
    props: mergeProps<'span'>(
      {
        className: cn(badgeVariants({ variant }), className),
      },
      props,
    ),
    render,
    state: {
      slot: 'badge',
      variant,
    },
  });
}

export { Badge, badgeVariants };
