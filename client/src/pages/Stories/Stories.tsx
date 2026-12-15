import { useCallback, useEffect, useState } from "react";
import { BookOpenText, RefreshCw, Star } from "lucide-react";
import { Link } from "react-router-dom";

import { Card, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingState } from "@/components/common/LoadingState";
import { PageContainer } from "@/components/layout/PageContainer";
import { friendlyErrorMessage } from "@/lib/errors";

export function Stories() {
  const [stories, setStories] = useState<readonly any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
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
    } catch (cause) {
      setError(
        friendlyErrorMessage(
          cause,
          "VEYRA could not load your saved stories. They were not changed. Try again or open support if this continues.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <PageContainer className="space-y-5 py-6 sm:py-7">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <p className="veyra-eyebrow">Candidate context</p>
          <h1 className="veyra-title mt-1 text-[27px]">Behavioral stories</h1>
          <p className="veyra-subtitle mt-2 max-w-2xl">
            Your STAR story library for behavioral interview answers. Stories stay on this device and
            are only used when you choose them for a session.
          </p>
        </div>
        <Button variant="outline" onClick={() => void load()} loading={loading}>
          <RefreshCw size={15} /> Refresh
        </Button>
      </header>

      {error && (
        <ErrorState
          title="Stories did not load"
          message={error}
          onRetry={() => void load()}
          retryLabel="Reload stories"
        />
      )}

      {loading && stories.length === 0 ? (
        <LoadingState label="Loading your stories…" rows={3} />
      ) : stories.length === 0 ? (
        <EmptyState
          icon={Star}
          title="No stories saved yet"
          description="Creating stories from this screen is not available in this beta build. Stories already saved to your workspace profile appear here; you can continue preparing from Profile and Documents."
          action={
            <Link to="/profile">
              <Button size="sm" variant="outline">
                <BookOpenText size={15} /> Open profile
              </Button>
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {stories.map((story) => (
            <Card key={story.id} className="veyra-lift">
              <CardContent className="p-4">
                <p className="text-sm font-semibold text-ink">
                  {story.title ?? "Untitled story"}
                </p>
                {story.skills?.length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {story.skills.slice(0, 6).map((skill: string) => (
                      <Badge key={skill} variant="default">
                        {skill}
                      </Badge>
                    ))}
                  </div>
                ) : null}
                {story.situation && (
                  <p className="mt-2 line-clamp-3 text-xs leading-5 text-ink-soft">
                    {story.situation}
                  </p>
                )}
                {story.result && (
                  <div className="mt-3 border-t border-line pt-2 text-xs leading-5 text-ink-soft">
                    <span className="font-semibold text-ink-faint">Result:</span> {story.result}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </PageContainer>
  );
}
