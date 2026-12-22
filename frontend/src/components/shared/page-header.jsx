import Link from "next/link";
import { ChevronRight } from "lucide-react";

export function PageHeader({ title, description, breadcrumbs, actions, badge }) {
  const visibleBreadcrumbs = breadcrumbs?.filter(crumb => crumb.href !== "/") || [];
  return (
    <div className="flex min-w-0 flex-col gap-4 border-b border-[#E2E8E3] pb-5 sm:pb-6">
      <div className="min-w-0 space-y-2">
        {visibleBreadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 text-xs text-[#64748B]">
            {visibleBreadcrumbs.map((crumb, idx) => (
              <span key={`${crumb.label}-${idx}`} className="inline-flex items-center gap-1">
                {idx > 0 && <ChevronRight className="h-3 w-3 text-[#64748B]" />}
                {crumb.href ? (
                  <Link href={crumb.href} className="hover:text-[#0A5030] transition-colors">
                    {crumb.label}
                  </Link>
                ) : (
                  <span className="font-medium text-[#17251D]">{crumb.label}</span>
                )}
              </span>
            ))}
          </nav>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="break-words text-2xl font-bold leading-tight tracking-tight text-[#17251D] sm:text-3xl">{title}</h1>
          {badge}
        </div>
        {description && (
          <p className="max-w-3xl text-sm leading-relaxed text-[#64748B] sm:text-base">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}
