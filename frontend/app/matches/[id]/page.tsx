import { Suspense } from "react";
import AppHeader from "../../components/AppHeader";
import MatchDetailContent from "./MatchDetailContent";

export default function MatchDetailRoute({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<main className="app-shell"><AppHeader /><div className="content"><p className="state-panel" role="status">Loading match…</p></div></main>}>
      <MatchDetailContent params={params} />
    </Suspense>
  );
}
