import { connection } from "next/server";
import { NewDictation } from "@/components/dictation/NewDictation";
import { PageHeading } from "@/components/ui/Card";
import { requirePageUser } from "@/lib/auth";
import { isDemoMode } from "@/lib/config";
import { getCheckRules, getTemplates } from "@/lib/rules";
import { listSamples } from "@/lib/samples";
import { getProvider } from "@/lib/store";

export default async function NewDictationPage() {
  await connection();
  const user = await requirePageUser("provider");
  const provider = await getProvider(user.id);
  const samples = await listSamples();
  return (
    <div className="flex flex-col">
      <section className="mx-auto w-full max-w-[1200px] px-6 pt-10 pb-8">
        <PageHeading before="New" highlight="dictation">
          Your browser streams the audio straight to Sully Streaming with a five-minute token from this server. Your API key never leaves the server, and no audio is stored.
        </PageHeading>
      </section>
      <section className="bg-cream">
        <div className="mx-auto w-full max-w-[1200px] px-6 py-10">
          <NewDictation
            templates={getTemplates()}
            samples={samples.map(({ slug, title, template, patient, trap, hasAudio, hasStream, seconds }) => ({ slug, title, template, patient, trap, hasAudio, hasStream, seconds }))}
            wordBoost={provider?.wordBoost ?? []}
            demo={isDemoMode()}
            lowConfidence={getCheckRules().lowConfidence}
          />
        </div>
      </section>
    </div>
  );
}
