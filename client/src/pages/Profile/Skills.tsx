import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select, SelectItem } from "@/components/ui/Select";
import { PageContainer } from "@/components/layout/PageContainer";
import { Edit3, Plus, Trash2, Zap } from "lucide-react";
import { friendlyErrorMessage } from "@/lib/errors";

const SKILL_LEVELS: readonly { value: string; label: string }[] = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
  { value: "expert", label: "Expert" },
];

export function Skills() {
  const [skills, setSkills] = useState<readonly any[]>([]);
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
        setSkills([]);
        return;
      }
      const candidateId = res.data[0].id;
      const list = await (window as any).veyra.candidate.listRecords({
        candidateId,
        type: "skill",
      });
      if (!list?.success) throw new Error(list?.error?.message ?? "Failed to load skills.");
      setSkills(list.data ?? []);
    } catch (e) {
      setError(friendlyErrorMessage(e, "VEYRA could not load your skills. Try again."));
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
        type: "skill",
        record: {
          ...form,
          id: form.id || crypto.randomUUID(),
        },
      });
      if (!res?.success) throw new Error(res?.error?.message ?? "Failed to save skill.");
      setForm(null);
      setEditingId(null);
      await load();
    } catch (e) {
      setSaveError(friendlyErrorMessage(e, "VEYRA could not save that skill. Try again."));
    } finally {
      setSaveBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this skill?")) return;
    setDeleteBusy(id);
    try {
      const profiles = await (window as any).veyra.candidate.listProfiles();
      const candidateId = profiles.data?.[0].id;
      if (!candidateId) throw new Error("No candidate profile found.");
      const res = await (window as any).veyra.candidate.deleteRecord({
        candidateId,
        type: "skill",
        recordId: id,
      });
      if (!res?.success) throw new Error(res?.error?.message ?? "Failed to delete skill.");
      await load();
    } catch (e) {
      setSaveError(friendlyErrorMessage(e, "VEYRA could not remove that skill. Try again."));
    } finally {
      setDeleteBusy(null);
    }
  };

  if (loading) {
    return (
      <PageContainer>
        <div className="flex items-center justify-center min-h-[300px]">
          <span className="text-sm text-[#777783]">Loading skills…</span>
        </div>
      </PageContainer>
    );
  }

  if (error) {
    return (
      <PageContainer>
        <div className="py-12 text-center">
          <h2 className="text-lg font-semibold text-[#292638]">Unable to load skills</h2>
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
              <h1 className="mt-1 text-[27px] font-semibold tracking-[-.035em] text-[#292638]">Skills</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-[#777783]">Track the skills you can evidence so practice questions stay relevant to your background.</p>
            </div>
            <Button
              onClick={() => {
                setForm({
                  id: "",
                  name: "",
                  category: "",
                  level: "intermediate",
                  yearsOfExperience: undefined,
                  evidenceIds: [],
                });
                setEditingId("new");
              }}
            >
              <Edit3 size={16} /> Add skill
            </Button>
          </header>
          {skills.length === 0 ? (
            <div className="mt-8 rounded-[14px] border border-dashed border-[#dcd9e6] bg-[#fafafd] py-12 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#f0edff] text-[#6352c8]">
                <Zap size={22} />
              </div>
              <h3 className="text-sm font-semibold text-[#302e3b]">No skills yet</h3>
              <p className="mx-auto mt-1.5 max-w-sm text-sm leading-6 text-[#777783]">
                Add your skills to help match you with relevant interview questions.
              </p>
            </div>
          ) : (
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {skills.map((skill) => (
                <Card key={skill.id} className={isEditing(skill.id) ? "border-primary/50" : "border-[#e8e6ef] shadow-[0_8px_24px_-22px_rgba(34,29,57,.35)]"}>
                  <CardContent className="p-4">
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-[#302e3b]">
                          {skill.name}
                        </p>
                        {skill.category && (
                          <p className="text-xs text-[#85848f]">{skill.category}</p>
                        )}
                        <Badge
                          variant={
                            skill.level === "expert"
                              ? "success"
                              : skill.level === "advanced"
                                ? "warning"
                                : skill.level === "intermediate"
                                  ? "default"
                                  : "info"
                          }
                        >
                          {skill.level.charAt(0).toUpperCase() + skill.level.slice(1)}
                        </Badge>
                        {skill.yearsOfExperience != null && (
                          <p className="text-xs text-[#85848f]">
                            {skill.yearsOfExperience} years experience
                          </p>
                        )}
                        {skill.evidenceIds?.length && (
                          <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-[#85848f]">
                            {skill.evidenceIds.slice(0, 3).map((eid: string, idx: number) => (
                              <Badge key={idx} variant="default">
                                Evidence #{idx + 1}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex items-end gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setForm({ ...skill });
                            setEditingId(skill.id);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleDelete(skill.id)}
                          disabled={deleteBusy === skill.id}
                        >
                          {deleteBusy === skill.id ? "Deleting…" : "Delete"}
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
                  {isEditing(form.id) ? "Edit skill" : "Add skill"}
                </h2>
              </CardHeader>
              <CardContent className="pt-0">
                <form onSubmit={handleSave} className="space-y-4">
                  <Input
                    label="Skill name"
                    id="name"
                    value={form.name}
                    onChange={(e) =>
                      setForm({ ...form, name: e.target.value })
                    }
                    error={saveError ? "Save failed. Try again." : undefined}
                  />
                  <Input
                    label="Category (e.g. Programming, Design, Management)"
                    id="category"
                    value={form.category}
                    onChange={(e) =>
                      setForm({ ...form, category: e.target.value })
                    }
                  />
                  <Select
                    label="Proficiency level"
                    value={form.level}
                    onValueChange={(value) =>
                      setForm({ ...form, level: value })
                    }
                  >
                    {SKILL_LEVELS.map((level) => (
                      <SelectItem key={level.value} value={level.value}>
                        {level.label}
                      </SelectItem>
                    ))}
                  </Select>
                  <Input
                    label="Years of experience (optional)"
                    type="number"
                    min="0"
                    id="yearsOfExperience"
                    value={form.yearsOfExperience ?? ""}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        yearsOfExperience:
                          e.target.value === ""
                            ? undefined
                            : Number(e.target.value),
                      })
                    }
                  />
                  <Input
                    label="Supporting evidence IDs (comma-separated)"
                    id="evidenceIds"
                    value={form.evidenceIds.join(", ")}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        evidenceIds: e.target.value
                          .split(",")
                          .map((t: string) => t.trim())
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
                    <Button type="submit" loading={saveBusy} disabled={saveBusy}>
                      Save skill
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


