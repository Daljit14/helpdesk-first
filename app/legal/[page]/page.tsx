import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import {
  LEGAL_LINKS,
  LEGAL_PAGES,
  type LegalPage,
  type LegalSlug,
} from "@/lib/legal/pages";

type Props = { params: Promise<{ page: string }> };

function getPage(slug: string): LegalPage | null {
  return Object.hasOwn(LEGAL_PAGES, slug)
    ? LEGAL_PAGES[slug as LegalSlug]
    : null;
}

export function generateStaticParams() {
  return Object.keys(LEGAL_PAGES).map((page) => ({ page }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = getPage((await params).page);
  return page
    ? {
        title: page.title,
        description: page.description,
        // Drafts stay out of search results.
        robots: { index: false },
      }
    : {};
}

export default async function LegalPageRoute({ params }: Props) {
  const slug = (await params).page;
  const page = getPage(slug);
  if (!page) notFound();

  return (
    <section className="flex flex-1 flex-col px-4 py-12 sm:px-6 lg:px-8">
      <article className="mx-auto grid w-full max-w-2xl gap-8">
        <PageHeader title={page.title} description={page.description} />
        <p
          role="note"
          className="rounded-2xl border border-border bg-muted p-4 text-sm"
        >
          <strong>Draft.</strong> A lawyer hasn&apos;t reviewed this page yet,
          so it may change. Last updated December 26, 2026.
        </p>
        {page.sections.map((section) => (
          <section key={section.heading} className="grid gap-3">
            <h2 className="text-xl font-semibold">{section.heading}</h2>
            {section.list && (
              <ul className="grid list-disc gap-2 pl-5 leading-relaxed">
                {section.list.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
            {section.table && (
              <div
                className="overflow-x-auto"
                role="region"
                aria-label={section.heading}
                tabIndex={0}
              >
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      {section.table.head.map((cell) => (
                        <th key={cell} scope="col" className="py-2 pr-4">
                          {cell}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {section.table.rows.map((row) => (
                      <tr
                        key={row[0]}
                        className="border-b border-border align-top"
                      >
                        {row.map((cell) => (
                          <td key={cell} className="py-2 pr-4">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {section.body?.map((paragraph) => (
              <p key={paragraph} className="leading-relaxed">
                {paragraph}
              </p>
            ))}
          </section>
        ))}
        <nav aria-label="Legal pages" className="border-t border-border pt-4">
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {LEGAL_LINKS.map(({ href, label }) => (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={href.endsWith(`/${slug}`) ? "page" : undefined}
                  className="underline underline-offset-4 aria-[current=page]:font-semibold aria-[current=page]:no-underline"
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </article>
    </section>
  );
}
