import { Building2 } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@hiresense/ui/components/avatar';
import { cn } from '@hiresense/ui/lib/utils';

export function CompanyLogo({
  logoUrl,
  name,
  className,
}: {
  logoUrl: string | null;
  name: string;
  className?: string;
}) {
  return (
    <Avatar className={cn('rounded-lg bg-muted after:rounded-lg', className)}>
      {logoUrl ? (
        <AvatarImage
          src={logoUrl}
          alt={name}
          referrerPolicy="no-referrer"
          className="rounded-lg object-contain"
        />
      ) : null}
      <AvatarFallback className="rounded-lg bg-muted">
        <Building2 className="size-4" />
      </AvatarFallback>
    </Avatar>
  );
}
