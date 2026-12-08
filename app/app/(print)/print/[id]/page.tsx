import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PrintBar } from "@/components/dictation/PrintBar";
import { canView, requirePageUser } from "@/lib/auth";
import { getClinic } from "@/lib/clinic";
import { formatDate } from "@/lib/format";
import { getTemplates } from "@/lib/rules";
import { getDictation } from "@/lib/store";

/** The note, print-ready (Print, or Save as PDF in the print dialog). An unsigned note carries a draft banner. */
export default async function PrintPage({ params }: PageProps<"/print/[id]">) {
  await connection();
  const user = await requirePageUser();
  const { id } = await params;
  const d = await getDictation(id);
  if (!d || !canView(user, d) || !d.draft.result) notFound();
  const note = d.draft.result;
  const clinic = getClinic();
  const label = getTemplates()[d.template]?.label ?? "Note";
  const plain = note.sections.map((s) => `${s.title.toUpperCase()}:\n${s.text}`).join("\n\n");

  return (
    <div className="mx-auto flex w-full max-w-[820px] flex-col gap-6 px-6 py-10 print:max-w-none print:px-0 print:py-0">
      <PrintBar text={plain} approved={Boolean(d.signed)} backHref={`/dictations/${d.id}`} />
      {!d.signed ? <p className="rounded-[16px] border border-ink p-4 text-[15px] font-medium">Draft: not signed yet. Do not use this note.</p> : null}
      <section className="flex flex-col gap-3">
        <div className="flex flex-col text-[13px] text-graphite">
          <span className="font-medium text-ink">{clinic.name}</span>
          {[clinic.address, clinic.phone ? `Phone ${clinic.phone}` : null, clinic.fax ? `Fax ${clinic.fax}` : null].filter(Boolean).join(" · ")}
        </div>
        <h1 className="text-[28px] font-medium tracking-[-0.02em]">{label}</h1>
        <dl className="grid grid-cols-[140px_1fr] gap-y-1 text-[14px]">
          <dt className="text-graphite">Patient</dt>
          <dd>
            {d.patient.name}
            {d.patient.dob ? `, born ${d.patient.dob}` : ""}
          </dd>
          <dt className="text-graphite">Dictated by</dt>
          <dd>
            {d.provider.name}, {d.provider.credentials}, {d.provider.specialty}
          </dd>
          <dt className="text-graphite">Dictated</dt>
          <dd>{formatDate(d.createdAt)}</dd>
        </dl>
      </section>
      <section className="flex flex-col gap-5 border-t border-ink pt-5 font-serif">
        {note.sections.map((s) => (
          <div key={s.key} className="flex flex-col gap-1">
            <h2 className="font-sans text-[13px] font-semibold tracking-[0.04em] uppercase">{s.title}</h2>
            <p className="text-[16px] leading-relaxed whitespace-pre-line">{s.text}</p>
          </div>
        ))}
      </section>
      <section className="border-t border-fog pt-4 text-[13px] text-graphite">
        {d.signed ? `Electronically signed by ${d.signed.by} on ${formatDate(d.signed.at)}. Dictated with speech recognition; the clinician reviewed it against the transcript before signing.` : "Not signed. Dictated with speech recognition; not yet reviewed by the clinician."}
      </section>
    </div>
  );
}
