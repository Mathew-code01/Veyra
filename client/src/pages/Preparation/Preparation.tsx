import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageContainer } from "@/components/layout/PageContainer";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";

const DOMAINS = [
  "software_engineering","data_science","cybersecurity","business_management","finance",
  "healthcare","education","human_resources","customer_support","sales","marketing",
  "legal","operations","leadership","general_employment"
];

const fieldClass =
  "mt-1.5 h-10 w-full rounded-[9px] border border-[#dedde5] bg-white px-3 text-sm text-[#302e3b] placeholder:text-[#a0a0a9] focus:border-[#8475d4] focus:outline-none focus:ring-2 focus:ring-[#8475d4]/20";

export function Preparation() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"practice" | "live">("practice");
  const [targetRole, setTargetRole] = useState("");
  const [domain, setDomain] = useState("general_employment");
  const [questionCount, setQuestionCount] = useState(5);
  const [jobDescription, setJobDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();

  const start = async () => {
    setBusy(true); setError(undefined); setMessage(undefined);
    try {
      const rt = (window as any).veyra?.runtime;
      if (!rt) throw new Error("Unified runtime API is not available in this build.");
      const created = await rt.createSession({
        mode,
        targetRole: targetRole.trim() || undefined,
        domain,
        questionCount,
        jobDescription: jobDescription.trim() || undefined,
        interviewType: "mixed",
      });
      if (!created?.success || !created?.data?.sessionId) {
        throw new Error(created?.error?.message ?? "Failed to create session.");
      }
      const started = await rt.startSession({ sessionId: created.data.sessionId });
      if (!started?.success) throw new Error(started?.error?.message ?? "Failed to start session.");
      setMessage(`Session ${created.data.sessionId} started.`);
      navigate(mode === "live" ? `/live?sessionId=${encodeURIComponent(created.data.sessionId)}` : `/practice?sessionId=${encodeURIComponent(created.data.sessionId)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start interview session.");
    } finally { setBusy(false); }
  };

  return (
    <PageContainer>
      <header className="mb-6 border-b border-[#e7e7ec] pb-5">
        <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#6B4FE0]">
          Preparation
        </p>
        <h1 className="mt-1 text-[27px] font-semibold tracking-[-.035em] text-[#292638]">
          Interview Preparation &amp; Setup
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[#777783]">
          Configure and start a practice or live session using the unified interview runtime. Capture,
          transcription and external requests stay off until you explicitly enable them.
        </p>
      </header>

      {error && (
        <p role="alert" className="mb-4 rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mb-4 rounded-[10px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {message}
        </p>
      )}

      <Card className="border-[#e8e6ef] shadow-[0_8px_24px_-22px_rgba(34,29,57,.35)]">
        <CardHeader className="border-b border-[#efedf3] bg-[#fcfbfd] px-5 py-4">
          <h2 className="text-sm font-semibold text-[#302e3b]">Session setup</h2>
        </CardHeader>
        <CardContent className="grid gap-4 p-5 sm:grid-cols-2">
          <label className="text-xs font-medium text-[#777783]">
            Workspace type
            <select className={fieldClass} value={mode} onChange={e=>setMode(e.target.value as "practice" | "live")}>
              <option value="practice">Practice</option>
              <option value="live">Live (assistance workspace)</option>
            </select>
          </label>
          <label className="text-xs font-medium text-[#777783]">
            Target role <span className="font-normal text-[#a0a0a9]">(optional)</span>
            <input className={fieldClass} value={targetRole} onChange={e=>setTargetRole(e.target.value)} placeholder="e.g. Nurse, Software Engineer, Product Manager" />
          </label>
          <label className="text-xs font-medium text-[#777783]">
            Professional domain
            <select className={fieldClass} value={domain} onChange={e=>setDomain(e.target.value)}>
              {DOMAINS.map(d=><option key={d} value={d}>{d.replace(/_/g," ")}</option>)}
            </select>
          </label>
          <label className="text-xs font-medium text-[#777783]">
            Question count (practice)
            <input type="number" min={1} max={20} className={fieldClass} value={questionCount} onChange={e=>setQuestionCount(Number(e.target.value||5))} />
          </label>
          <label className="text-xs font-medium text-[#777783] sm:col-span-2">
            Job description / context <span className="font-normal text-[#a0a0a9]">(optional)</span>
            <textarea className="mt-1.5 min-h-28 w-full rounded-[9px] border border-[#dedde5] bg-white px-3 py-2.5 text-sm text-[#302e3b] placeholder:text-[#a0a0a9] focus:border-[#8475d4] focus:outline-none focus:ring-2 focus:ring-[#8475d4]/20" value={jobDescription} onChange={e=>setJobDescription(e.target.value)} placeholder="Paste target job description or interview context (stays local unless explicitly authorized elsewhere)." />
          </label>
          <div className="flex flex-wrap items-center gap-3 border-t border-[#efedf3] pt-4 sm:col-span-2">
            <Button onClick={()=>void start()} loading={busy}>Start session</Button>
            <p className="max-w-xl text-xs leading-5 text-[#85848f]">Live audio and screen capture remain user-initiated and may be unavailable in this environment; no fake capture or transcription is shown.</p>
          </div>
        </CardContent>
      </Card>
    </PageContainer>
  );
}
