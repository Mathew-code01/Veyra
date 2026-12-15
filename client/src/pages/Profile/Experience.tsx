import { useCallback, useEffect, useState } from "react";
import { Briefcase, Edit3, Trash2 } from "lucide-react";
import { Switch } from "@/components/ui/Switch";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { PageContainer } from "@/components/layout/PageContainer";
import { friendlyErrorMessage } from "@/lib/errors";

export function Experience() {
  const [experiences, setExperiences] = useState<readonly any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<any>(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await (window as any).veyra.candidate.listProfiles();
      if (!res?.success || !(res.data ?? []).length) {
        setExperiences([]);
        return;
      }
      const candidateId = res.data[0].id;
      const list = await (window as any).veyra.candidate.listRecords({
        candidateId,
        type: "experience",
      });
      if (!list?.success) throw new Error(list?.error?.message ?? "Failed to load experiences.");
      setExperiences(list.data ?? []);
    } catch (e) {
      setError(friendlyErrorMessage(e, "VEYRA could not load your experience entries. Try again."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveBusy(true);
    setSaveError(null);
    try {
      const res = await (window as any).veyra.candidate.saveRecord({
        type: "experience",
        record: {
          ...form,
          id: form.id || crypto.randomUUID(),
        },
      });
      if (!res?.success) throw new Error(res?.error?.message ?? "Failed to save experience.");
      setForm(null);
      setEditingId(null);
      await load();
    } catch (e) {
      setSaveError(friendlyErrorMessage(e, "VEYRA could not save that experience entry. Try again."));
    } finally {
      setSaveBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this experience?")) return;
    setDeleteBusy(id);
    try {
      // Get profile to know candidateId
      const profiles = await (window as any).veyra.candidate.listProfiles();
      const candidateId = profiles.data?.[0]?.id;
      if (!candidateId) throw new Error("No candidate profile found.");
      const res = await (window as any).veyra.candidate.deleteRecord({
        candidateId,
        type: "experience",
        recordId: id,
      });
      if (!res?.success) throw new Error(res?.error?.message ?? "Failed to delete experience.");
      await load();
    } catch (e) {
      setSaveError(friendlyErrorMessage(e, "VEYRA could not remove that experience entry. Try again."));
    } finally {
      setDeleteBusy(null);
    }
  };

  if (loading) {
    return (
      <PageContainer>
        <div className="flex items-center justify-center min-h-[300px]">
          <span className="text-sm text-[#777783]">Loading experience…</span>
        </div>
      </PageContainer>
    );
  }

  if (error) {
    return (
      <PageContainer>
        <div className="py-12 text-center">
          <h2 className="text-lg font-semibold text-[#292638]">Unable to load experience</h2>
          <p className="mt-2 text-sm text-[#777783]">{error}</p>
          <Button className="mt-4" onClick={() => void load()} variant="outline">
            Try again
          </Button>
        </div>
      </PageContainer>
    );
  }

  const isEditing = (id: string) => editingId === id;

  return (
    <PageContainer>
      {error && (
        <p role="alert" className="mt-4 rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>
      )}
      <div className="flex flex-col lg:flex-row gap-6">
        <div className="flex-1">
          <header className="mb-4 flex flex-wrap items-start justify-between gap-4 border-b border-[#e7e7ec] pb-5">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#6B4FE0]">Candidate context</p>
              <h1 className="mt-1 text-[27px] font-semibold tracking-[-.035em] text-[#292638]">Work Experience</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-[#777783]">Keep your roles and verified achievements ready so answers start from real examples.</p>
            </div>
            <Button
              onClick={() => {
                setForm({
                  id: "",
                  company: "",
                  title: "",
                  location: "",
                  startDate: "",
                  endDate: "",
                  current: false,
                  description: "",
                  achievements: [],
                  technologies: [],
                });
                setEditingId("new");
              }}
            >
              <Edit3 size={16} /> Add experience
            </Button>
          </header>
          {experiences.length === 0 ? (
            <div className="mt-8 rounded-[14px] border border-dashed border-[#dcd9e6] bg-[#fafafd] py-12 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#f0edff] text-[#6352c8]">
                <Briefcase size={22} />
              </div>
              <h3 className="text-sm font-semibold text-[#302e3b]">No experience yet</h3>
              <p className="mx-auto mt-1.5 max-w-sm text-sm leading-6 text-[#777783]">
                Add your work experience to ground interview answers in real examples.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {experiences.map((exp) => (
                <Card
                  key={exp.id}
                  className={isEditing(exp.id) ? "border-primary/50" : "border-[#e8e6ef] shadow-[0_8px_24px_-22px_rgba(34,29,57,.35)]"}
                >
                  <CardContent className="p-4">
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-[#302e3b]">
                          {exp.title}
                        </p>
                        <p className="text-xs text-[#85848f]">{exp.company}</p>
                        {exp.location && (
                          <p className="text-xs text-[#85848f]">{exp.location}</p>
                        )}
                        <div className="mt-1.5 flex gap-1.5 text-[10px] text-[#85848f]">
                          <span>{exp.startDate}</span>
                          {exp.current ? (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700">
                              Present
                            </span>
                          ) : (
                            exp.endDate && <span>- {exp.endDate}</span>
                          )}
                        </div>
                        {exp.technologies?.length && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {exp.technologies.slice(0, 6).map((t: string) => (
                              <Badge key={t} variant="default">
                                {t}
                              </Badge>
                            ))}
                          </div>
                        )}
                        {exp.description && (
                          <p className="mt-2 text-sm leading-6 text-[#4E5A7E] line-clamp-2">
                            {exp.description}
                          </p>
                        )}
                        {exp.achievements?.length && (
                          <div className="mt-2">
                            <p className="text-xs text-[#85848f] uppercase tracking-wider mb-1">
                              Achievements
                            </p>
                            <ul className="text-sm leading-6 text-[#4E5A7E] list-disc list-inside space-y-1">
                              {exp.achievements.map((a: string, idx: number) => (
                                <li key={idx}>{a}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                      <div className="flex items-end gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setForm({ ...exp });
                            setEditingId(exp.id);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleDelete(exp.id)}
                          disabled={deleteBusy === exp.id}
                        >
                          {deleteBusy === exp.id ? "Deleting…" : "Delete"}
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>

        {form && (
          <div className="flex-1 lg:w-[420px]">
            <Card>
              <CardHeader>
                <h2 className="text-base font-semibold text-white">
                  {isEditing(form.id) ? "Edit experience" : "Add experience"}
                </h2>
              </CardHeader>
              <CardContent className="pt-0">
                <form onSubmit={handleSave} className="space-y-4">
                  <Input
                    label="Company"
                    id="company"
                    value={form.company}
                    onChange={(e) =>
                      setForm({ ...form, company: e.target.value })
                    }
                    error={saveError ? "Save failed. Try again." : undefined}
                  />
                  <Input
                    label="Job title"
                    id="title"
                    value={form.title}
                    onChange={(e) =>
                      setForm({ ...form, title: e.target.value })
                    }
                  />
                  <Input
                    label="Location"
                    id="location"
                    value={form.location}
                    onChange={(e) =>
                      setForm({ ...form, location: e.target.value })
                    }
                  />
                  <div className="flex gap-2">
                    <Input
                      label="Start date"
                      type="date"
                      value={form.startDate}
                      onChange={(e) =>
                        setForm({ ...form, startDate: e.target.value })
                      }
                    />
                    <Input
                      label="End date"
                      type="date"
                      value={form.current ? "" : form.endDate}
                      onChange={(e) =>
                        setForm({ ...form, endDate: e.target.value })
                      }
                      disabled={form.current}
                    />
                    <Switch
                      label="Current role"
                      checked={form.current}
                      onCheckedChange={(checked) =>
                        setForm({ ...form, current: checked })
                      }
                    />
                  </div>
                  <Textarea
                    label="Description"
                    id="description"
                    value={form.description}
                    onChange={(e) =>
                      setForm({ ...form, description: e.target.value })
                    }
                  />
                  <Input
                    label="Technologies (comma-separated)"
                    id="technologies"
                    value={form.technologies.join(", ")}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        technologies: e.target.value
                          .split(",")
                          .map((t: string) => t.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                  <Textarea
                    label="Achievements (one per line)"
                    id="achievements"
                    value={form.achievements.join("\n")}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        achievements: e.target.value
                          .split("\n")
                          .map((a: string) => a.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                  <div className="mt-6 flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setForm(null);
                        setEditingId(null);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      loading={saveBusy}
                      disabled={saveBusy}
                    >
                      Save experience
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </PageContainer>
  );
}
