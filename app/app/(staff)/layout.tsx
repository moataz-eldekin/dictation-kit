import { TopBar } from "@/components/TopBar";
import { getCurrentUser } from "@/lib/auth";
import { isDemoMode } from "@/lib/config";

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  return (
    <>
      <TopBar demo={isDemoMode()} user={user} />
      <main className="flex flex-1 flex-col">{children}</main>
      <footer className="mx-auto w-full max-w-[1200px] px-6 py-10 text-[14px] text-graphite">
        Built on Sully Streaming, Transcription and Note Generation. Spoken commands, filing and every check are plain code. The note is a draft in the clinician&apos;s own words until the clinician reads it next to the transcript and signs it. It is not medical advice.
      </footer>
    </>
  );
}
