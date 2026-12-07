import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { PageContainer } from "@/components/layout/PageContainer";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";

export function InterviewSetup() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<"practice" | "live">((params.get("mode") as any) === "live" ? "live" : "practice");
  const [targetRole, setTargetRole] = useState("");
  const [domain, setDomain] = useState("general_employment");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();

  const runtime = (window as any).veyra?.runtime;
  const audio = (window as any).veyra?.audio;
  const capture = (window as any).veyra?.capture;

  const checks = useMemo(() => ([
    { name: "Unified runtime", ok: Boolean(runtime), detail: runtime ? "Available via preload IPC." : "Unavailable." },
    { name: "Audio capture IPC", ok: Boolean(audio), detail: audio ? "Device/permission/session APIs exposed; real microphone capture depends on renderer/device support and is user-initiated." : "Unavailable." },
    { name: "Screen capture IPC", ok: Boolean(capture), detail: capture ? "Source listing/session APIs exposed; real capture/vision inference not guaranteed in this environment." : "Unavailable." },
  ]), [runtime, audio, capture]);

  const start = async () => {
    setBusy(true); setError(undefined); setInfo(undefined);
    try {
      if (!runtime) throw new Error("Runtime API unavailable.");
      const created = await runtime.createSession({ mode, targetRole: targetRole.trim() || undefined, domain, interviewType: "mixed", questionCount: 5 });
      if (!created?.success || !created?.data?.sessionId) throw new Error(created?.error?.message ?? "Failed to create session.");
      await runtime.startSession({ sessionId: created.data.sessionId });
      setInfo(`Started ${mode} session ${created.data.sessionId}.`);
      navigate(mode === "live" ? `/live?sessionId=${encodeURIComponent(created.data.sessionId)}` : `/practice?sessionId=${encodeURIComponent(created.data.sessionId)}`);
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to start session."); }
    finally { setBusy(false); }
  };

  return (
    <PageContainer>
      <header className="mb-6 border-b border-[#e7e7ec] pb-5">
        <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#85848f]">Get ready</p>
        <h1 className="mt-1 text-[27px] font-semibold tracking-[-.035em] text-[#292638]">Set up your session</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[#777783]">Choose a practice or live workspace and add role context. Capture and transcription stay off until you explicitly enable them.</p>
      </header>
      {error && <p role="alert" className="mt-4 rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      {info && <p role="status" className="mt-4 rounded-[10px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{info}</p>}

      <div className="grid gap-4 lg:grid-cols-[1.1fr_.9fr]">
        <Card className="border-[#e8e6ef] shadow-[0_8px_24px_-22px_rgba(34,29,57,.35)]"><CardHeader className="border-b border-[#efedf3] bg-[#fcfbfd] px-5 py-4"><h2 className="text-sm font-semibold text-[#302e3b]">Session configuration</h2></CardHeader><CardContent className="grid gap-4 p-5">
          <label className="text-xs font-medium text-[#777783]">Workspace type
            <select className="mt-1.5 h-10 w-full rounded-[9px] border border-[#dedde5] bg-white px-3 text-sm text-[#302e3b] focus:border-[#8475d4] focus:outline-none focus:ring-2 focus:ring-[#8475d4]/20" value={mode} onChange={e=>setMode(e.target.value as any)}>
              <option value="practice">Practice (typed, evaluated)</option>
              <option value="live">Live workspace (assistance)</option>
            </select>
          </label>
          <label className="text-xs font-medium text-[#777783]">Target role <span className="font-normal text-[#a0a0a9]">(optional)</span>
            <input className="mt-1.5 h-10 w-full rounded-[9px] border border-[#dedde5] bg-white px-3 text-sm text-[#302e3b] placeholder:text-[#a0a0a9] focus:border-[#8475d4] focus:outline-none focus:ring-2 focus:ring-[#8475d4]/20" value={targetRole} onChange={e=>setTargetRole(e.target.value)} placeholder="e.g. Product designer" />
          </label>
          <label className="text-xs font-medium text-[#777783]">Interview domain
            <input className="mt-1.5 h-10 w-full rounded-[9px] border border-[#dedde5] bg-white px-3 text-sm text-[#302e3b] placeholder:text-[#a0a0a9] focus:border-[#8475d4] focus:outline-none focus:ring-2 focus:ring-[#8475d4]/20" value={domain} onChange={e=>setDomain(e.target.value)} placeholder="e.g. healthcare, software_engineering, finance" />
          </label>
          <div className="flex flex-wrap gap-2 border-t border-[#efedf3] pt-4">
            <Button onClick={()=>void start()} loading={busy}>Create & start</Button>
            <Link to="/preparation"><Button variant="outline">Detailed preparation</Button></Link>
          </div>
        </CardContent></Card>

        <Card className="border-[#e8e6ef] shadow-[0_8px_24px_-22px_rgba(34,29,57,.35)]"><CardHeader className="border-b border-[#efedf3] bg-[#fcfbfd] px-5 py-4"><h2 className="text-sm font-semibold text-[#302e3b]">Device & permission readiness</h2></CardHeader><CardContent className="space-y-3 p-5 text-sm">
          {checks.map(c => (
            <div key={c.name} className="rounded-[10px] border border-[#ecebf0] bg-[#fafafd] p-3">
              <div className="flex items-center justify-between gap-3"><span className="font-medium text-[#383744]">{c.name}</span><span className={`rounded-full px-2 py-1 text-[10px] font-medium ${c.ok?"bg-emerald-50 text-emerald-800":"bg-amber-50 text-amber-800"}`}>{c.ok?"Available":"Unavailable"}</span></div>
              <p className="mt-1 text-xs leading-5 text-[#85848f]">{c.detail}</p>
            </div>
          ))}
          <p className="text-xs text-[#4E5A7E]">No microphone or screen capture starts automatically. Hardware transcription/vision pipelines are environment-dependent and reported honestly when unavailable.</p>
        </CardContent></Card>
      </div>
    </PageContainer>
  );
}
