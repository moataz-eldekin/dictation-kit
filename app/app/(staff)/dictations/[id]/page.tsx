import { notFound } from "next/navigation";
import { connection } from "next/server";
import { DictationView } from "@/components/dictation/DictationView";
import { canView, requirePageUser } from "@/lib/auth";
import { getCheckRules, getTemplates } from "@/lib/rules";
import { getDictation } from "@/lib/store";

export default async function DictationPage({ params }: PageProps<"/dictations/[id]">) {
  await connection();
  const user = await requirePageUser();
  const { id } = await params;
  const d = await getDictation(id);
  // Another clinician's dictation looks exactly like a missing one.
  if (!d || !canView(user, d)) notFound();
  return <DictationView initial={d} readOnly={d.provider.id !== user.id} templateLabel={getTemplates()[d.template]?.label ?? d.template} rules={getCheckRules()} />;
}
