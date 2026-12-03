import { useCallback, useEffect, useState } from "react";
import { Star } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { PageContainer } from "@/components/layout/PageContainer";

export function Stories() {
  const [stories, setStories] = useState<readonly any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await (window as any).veyra.candidate.listProfiles();
      if (!res?.success || !(res.data ?? []).length) {
        setStories([]);
        return;
      }
      const candidateId = res.data[0].id;
      const list = await (window as any).veyra.candidate.listRecords({
        candidateId,
        type: "story",
      });
      if (!list?.success) throw new Error(list?.error?.message ?? "Failed to load stories.");
      setStories(list.data ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load stories.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading) {
    return (
      <PageContainer>
        <div className="flex min-h-[300px] items-center justify-center">
          <span className="text-sm text-[#777783]">Loading stories…</span>
        </div>
      </PageContainer>
    );
  }

  if (error) {
    return (
      <PageContainer>
        <div className="py-12 text-center">
          <h2 className="text-lg font-semibold text-[#292638]">Unable to load stories</h2>
          <p className="mt-2 text-sm text-[#777783]">{error}</p>
          <Button className="mt-4" onClick={() => void load()} variant="outline">
            Try again
          </Button>
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <header className="mb-6 border-b border-[#e7e7ec] pb-5">
        <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#6B4FE0]">
          Candidate context
        </p>
        <h1 className="mt-1 text-[27px] font-semibold tracking-[-.035em] text-[#292638]">
          Behavioral Stories
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[#777783]">
          Your STAR story library for behavioral interview answers. Stories stay on this device and
          are only used when you choose them for a session.
        </p>
      </header>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {stories.length === 0 ? (
          <div className="col-span-full rounded-[14px] border border-dashed border-[#dcd9e6] bg-[#fafafd] p-10 text-center sm:col-span-2 lg:col-span-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#f0edff] text-[#6352c8]">
              <Star size={22} />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-[#302e3b]">No stories yet</h3>
            <p className="mx-auto mt-1.5 max-w-sm text-sm leading-6 text-[#777783]">
              Build your STAR story library to answer behavioral questions with confirmed examples.
            </p>
          </div>
        ) : (
          stories.map((story) => (
            <Card key={story.id} className="border-[#e8e6ef] shadow-[0_8px_24px_-22px_rgba(34,29,57,.35)]">
              <CardContent className="p-4">
                <div className="flex min-w-0 flex-col gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#302e3b]">{story.title}</p>
                    {story.skills?.length ? (
                      <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-[#85848f]">
                        {story.skills.slice(0, 6).map((s: string) => (
                          <Badge key={s} variant="default">
                            {s}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                    <p className="mt-2 line-clamp-2 text-sm leading-6 text-[#4E5A7E]">
                      {story.situation}
                    </p>
                    {story.result && (
                      <div className="mt-3 border-t border-[#ecebf0] pt-2 text-sm leading-6 text-[#4E5A7E]">
                        <span className="font-semibold text-[#85848f]">Result:</span> {story.result}
                      </div>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </PageContainer>
  );
}
