import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Edit3,
  FolderKanban,
  Trash2,
} from "lucide-react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { PageContainer } from "@/components/layout/PageContainer";
import { friendlyErrorMessage } from "@/lib/errors";

export function Projects() {
  const [projects, setProjects] = useState<readonly any[]>([]);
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
        setProjects([]);
        return;
      }
      const candidateId = res.data[0].id;
      const list = await (window as any).veyra.candidate.listRecords({
        candidateId,
        type: "project",
      });
      if (!list?.success) throw new Error(list?.error?.message ?? "Failed to load projects.");
      setProjects(list.data ?? []);
    } catch (e) {
      setError(friendlyErrorMessage(e, "VEYRA could not load your projects. Try again."));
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
        type: "project",
        record: {
          ...form,
          id: form.id || crypto.randomUUID(),
        },
      });
      if (!res?.success) throw new Error(res?.error?.message ?? "Failed to save project.");
      setForm(null);
      setEditingId(null);
      await load();
    } catch (e) {
      setSaveError(friendlyErrorMessage(e, "VEYRA could not save that project. Try again."));
    } finally {
      setSaveBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this project?")) return;
    setDeleteBusy(id);
    try {
      const profiles = await (window as any).veyra.candidate.listProfiles();
      const candidateId = profiles.data?.[0].id;
      if (!candidateId) throw new Error("No candidate profile found.");
      const res = await (window as any).veyra.candidate.deleteRecord({
        candidateId,
        type: "project",
        recordId: id,
      });
      if (!res?.success) throw new Error(res?.error?.message ?? "Failed to delete project.");
      await load();
    } catch (e) {
      setSaveError(friendlyErrorMessage(e, "VEYRA could not remove that project. Try again."));
    } finally {
      setDeleteBusy(null);
    }
  };

  if (loading) {
    return (
      <PageContainer>
        <div className="flex items-center justify-center min-h-[300px]">
          <span className="text-sm text-[#777783]">Loading projects…</span>
        </div>
      </PageContainer>
    );
  }

  if (error) {
    return (
      <PageContainer>
        <div className="py-12 text-center">
          <h2 className="text-lg font-semibold text-[#292638]">Unable to load projects</h2>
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
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-[#e7e7ec] pb-5">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#6B4FE0]">Candidate context</p>
          <h1 className="mt-1 text-[27px] font-semibold tracking-[-.035em] text-[#292638]">Projects</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#777783]">Capture the projects you want to draw on in interviews, with your role, decisions and verified outcomes.</p>
        </div>
        <Button
          onClick={() => {
            setForm({
              id: "",
              name: "",
              description: "",
              role: "",
              technologies: [],
              responsibilities: [],
              achievements: [],
              challenges: [],
              solutions: [],
              outcomes: [],
              startDate: "",
              endDate: "",
              repositoryUrl: "",
              liveUrl: "",
            });
            setEditingId("new");
          }}
        >
          <Edit3 size={16} /> Add project
        </Button>
      </header>
      <div className="flex flex-col lg:flex-row gap-6">
        <div className="flex-1">
          {projects.length === 0 ? (
            <div className="mt-8 rounded-[14px] border border-dashed border-[#dcd9e6] bg-[#fafafd] py-12 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#f0edff] text-[#6352c8]">
                <FolderKanban size={22} />
              </div>
              <h3 className="text-sm font-semibold text-[#302e3b]">No projects yet</h3>
              <p className="mx-auto mt-1.5 max-w-sm text-sm leading-6 text-[#777783]">
                Add your projects to demonstrate your technical impact in interviews.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {projects.map((proj) => (
                <Card key={proj.id} className={isEditing(proj.id) ? "border-primary/50" : "border-[#e8e6ef] shadow-[0_8px_24px_-22px_rgba(34,29,57,.35)]"}>
                  <CardContent className="p-4">
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-[#302e3b]">
                          {proj.name}
                        </p>
                        {proj.role && <p className="text-xs text-[#85848f]">{proj.role}</p>}
                        <div className="mt-1 flex gap-2 text-[10px] text-[#85848f]">
                          {proj.startDate && <span>{proj.startDate}</span>}
                          {proj.endDate && <span>- {proj.endDate}</span>}
                        </div>
                        {proj.technologies?.length && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {proj.technologies.slice(0, 6).map((t: string) => (
                              <Badge key={t} variant="default">
                                {t}
                              </Badge>
                            ))}
                          </div>
                        )}
                        {proj.description && (
                          <p className="mt-2 text-sm leading-6 text-[#4E5A7E] line-clamp-2">
                            {proj.description}
                          </p>
                        )}
                        {proj.achievements?.length && (
                          <div className="mt-2">
                            <p className="text-xs text-[#85848f] uppercase tracking-wider mb-1">
                              Achievements
                            </p>
                            <ul className="text-sm leading-6 text-[#4E5A7E] list-disc list-inside space-y-1">
                              {proj.achievements.map((a: string, idx: number) => (
                                <li key={idx}>{a}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                      <div className="flex items-end gap-2">
                        <Link
                          to={`/projects/${proj.id}`}
                          className="text-xs font-medium text-[#6B4FE0] hover:underline"
                        >
                          View details
                        </Link>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setForm({ ...proj });
                            setEditingId(proj.id);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleDelete(proj.id)}
                          disabled={deleteBusy === proj.id}
                        >
                          {deleteBusy === proj.id ? "Deleting…" : "Delete"}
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
            <Card className="border-[#e8e6ef] shadow-[0_8px_24px_-22px_rgba(34,29,57,.35)]">
              <CardHeader className="border-b border-[#efedf3] bg-[#fcfbfd] px-5 py-4">
                <h2 className="text-sm font-semibold text-[#302e3b]">
                  {isEditing(form.id) ? "Edit project" : "Add project"}
                </h2>
              </CardHeader>
              <CardContent className="p-5">
                <form onSubmit={handleSave} className="space-y-4">
                  <Input
                    label="Project name"
                    id="name"
                    value={form.name}
                    onChange={(e) =>
                      setForm({ ...form, name: e.target.value })
                    }
                    error={saveError ? "Save failed. Try again." : undefined}
                  />
                  <Input
                    label="Your role"
                    id="role"
                    value={form.role}
                    onChange={(e) =>
                      setForm({ ...form, role: e.target.value })
                    }
                  />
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
                    value={form.endDate}
                    onChange={(e) =>
                      setForm({ ...form, endDate: e.target.value })
                    }
                  />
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
                    label="Responsibilities (one per line)"
                    id="responsibilities"
                    value={form.responsibilities.join("\n")}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        responsibilities: e.target.value
                          .split("\n")
                          .map((r: string) => r.trim())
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
                  <Textarea
                    label="Challenges (one per line)"
                    id="challenges"
                    value={form.challenges.join("\n")}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        challenges: e.target.value
                          .split("\n")
                          .map((c: string) => c.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                  <Textarea
                    label="Solutions (one per line)"
                    id="solutions"
                    value={form.solutions.join("\n")}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        solutions: e.target.value
                          .split("\n")
                          .map((s: string) => s.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                  <Textarea
                    label="Outcomes (one per line)"
                    id="outcomes"
                    value={form.outcomes.join("\n")}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        outcomes: e.target.value
                          .split("\n")
                          .map((o: string) => o.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                  <div className="flex gap-2">
                    <Input
                      label="Repository URL"
                      type="url"
                      id="repositoryUrl"
                      value={form.repositoryUrl}
                      onChange={(e) =>
                        setForm({ ...form, repositoryUrl: e.target.value })
                      }
                    />
                    <Input
                      label="Live URL"
                      type="url"
                      id="liveUrl"
                      value={form.liveUrl}
                      onChange={(e) =>
                        setForm({ ...form, liveUrl: e.target.value })
                      }
                    />
                  </div>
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
                    <Button type="submit" loading={saveBusy} disabled={saveBusy}>
                      Save project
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
