import Link from "next/link";
import { connection } from "next/server";
import { ArrowRight, Mic, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeading } from "@/components/ui/Card";
import { requirePageUser } from "@/lib/auth";
import { blockingIssues } from "@/lib/checks";
import { dictationStatus, formatDate, formatMoney, formatSeconds, STATUS_LABELS, totalCost } from "@/lib/format";
import { getTemplates } from "@/lib/rules";
import { listDictations, listProviders } from "@/lib/store";
import type { Dictation } from "@/lib/types";

export default async function HomePage() {
  await connection();
  const user = await requirePageUser();
  const isAdmin = user.role === "admin";
  const all = await listDictations();
  // Clinicians see only their own dictations; the admin sees everyone's (read only).
  const list = isAdmin ? all : all.filter((d) => d.provider.id === user.id);
  const activeIds = new Set((await listProviders()).map((p) => p.id));

  return (
    <div className="flex flex-col">
      <section className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-6 pt-10 pb-12 md:flex-row md:items-end md:justify-between">
        <PageHeading before={isAdmin ? "All" : "Your"} highlight="dictations">
          Dictate a report, an op note, a letter or a progress note. You see the words as Sully hears them, spoken headings and commands file them in plain code, and the note keeps your words. Plain-code checks compare the note with what you said before you sign.
        </PageHeading>
        {isAdmin ? null : <ButtonLink href="/dictations/new">New dictation</ButtonLink>}
      </section>

      <section className="bg-cream">
        <div className="mx-auto w-full max-w-[1200px] px-6 py-12">
          {list.length === 0 ? <EmptyState isAdmin={isAdmin} /> : <List items={list} activeIds={activeIds} />}
        </div>
      </section>
    </div>
  );
}

function List({ items, activeIds }: { items: Dictation[]; activeIds: Set<string> }) {
  const templates = getTemplates();
  return (
    <ul className="flex flex-col gap-3" aria-label="Dictations">
      {items.map((d) => {
        const status = dictationStatus(d);
        const problems = d.draft.result ? blockingIssues(d.draft.result.issues).length : 0;
        return (
          <li key={d.id}>
            <Link
              href={`/dictations/${d.id}`}
              className="group grid grid-cols-1 gap-3 rounded-[16px] border border-fog bg-paper p-5 hover:border-silver md:grid-cols-[1.4fr_1fr_1.6fr_auto] md:items-center md:gap-6 md:px-6"
            >
              <div className="flex flex-col gap-1">
                <span className="text-[16px] font-medium">{d.patient.name}</span>
                <span className="text-[14px] text-graphite">
                  {templates[d.template]?.label ?? d.template} · {formatSeconds(d.seconds)} · {formatDate(d.createdAt)}
                </span>
              </div>
              <div className="flex flex-col gap-1 text-[14px]">
                <span>{d.provider.name}</span>
                <span className="text-graphite">{activeIds.has(d.provider.id) ? d.provider.specialty : "Former clinician"}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={status === "signed" ? "fog" : "outline"}>{STATUS_LABELS[status]}</Badge>
                {d.draft.result ? <Badge tone="outline">{d.draft.result.mode === "clean" ? "Clean up" : "Keep my words"}</Badge> : null}
                {d.filed.notFiled.length ? <Badge tone="sky">Line to an AI not filed</Badge> : null}
                {problems && status === "review" ? (
                  <Badge tone="sky">
                    <TriangleAlert aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
                    {problems} to check
                  </Badge>
                ) : null}
                <Badge tone="outline">{formatMoney(totalCost(d))}</Badge>
                {d.demo ? <Badge>Demo</Badge> : null}
              </div>
              <ArrowRight aria-hidden className="hidden h-5 w-5 text-graphite transition group-hover:translate-x-0.5 md:block" strokeWidth={1.5} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function EmptyState({ isAdmin }: { isAdmin: boolean }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-[16px] bg-paper px-6 py-16 text-center">
      <Mic aria-hidden className="h-8 w-8 text-graphite" strokeWidth={1.5} />
      <h2 className="text-[24px] font-medium tracking-[-0.02em]">No dictations yet</h2>
      {isAdmin ? null : (
        <>
          <p className="max-w-md text-graphite">Dictate with your microphone, stream one of the sample recordings, or upload a recording.</p>
          <ButtonLink href="/dictations/new">Start your first dictation</ButtonLink>
        </>
      )}
    </div>
  );
}
