import type { ReactNode } from "react";
import { categories } from "@/lib/helpdesk-data";

/**
 * Header for /browse, styled like the home page: a plain title and lead,
 * a short line of live counts and the search box (children).
 */
export function BrowseHero({
  guideCount,
  platformCount,
  children,
}: {
  guideCount: number;
  platformCount: number;
  children: ReactNode;
}) {
  return (
    <section className="hf-rise mx-auto w-full max-w-3xl pt-6 text-center sm:pt-10">
      <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.01em] sm:text-[32px]">
        Browse solutions
      </h1>
      <p className="mx-auto mt-2 max-w-xl text-[15px] text-muted-foreground">
        Search issues, filter by category, or choose a platform to find Level-1
        support guidance.
      </p>
      <p className="mt-2 text-[13px] text-muted-foreground">
        {guideCount} guides · {categories.length} categories · {platformCount}{" "}
        platforms
      </p>
      <div className="mt-6 text-left">{children}</div>
    </section>
  );
}
